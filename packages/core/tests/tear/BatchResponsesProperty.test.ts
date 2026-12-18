import { Effect } from "effect";
import { describe, expect } from "vitest";
import { propTest } from "@anomaly/tear/pbt/vitest";
import { gen, property } from "@anomaly/tear/pbt";
import { OBSSocket } from "../../src/index.js";

const requestTypes = [
  "GetInputList",
  "GetSceneList",
  "GetSourceFilterList",
  "SetInputSettings",
] as const;

const requestType = gen.constantFrom(...requestTypes);
const requestData = gen.array(
  gen.array(gen.int({ min: -5, max: 5 }), { minLength: 0, maxLength: 4 }),
  { minLength: 1, maxLength: 6 }
);

const toRequests = (
  types: ReadonlyArray<string>,
  data: ReadonlyArray<ReadonlyArray<number>>
): ReadonlyArray<{ requestType: string; requestData: { values: ReadonlyArray<number> } }> =>
  types.map((type, index) => ({
    requestType: type,
    requestData: { values: data[index] ?? [] },
  }));

const successResponse = (
  index: number,
  values: ReadonlyArray<number>
) => ({
  requestId: String(index),
  requestStatus: { result: true as const, code: 100 },
  responseData: { index, values },
});

const failureResponse = (
  index: number,
  code: number,
  comment: string
) => ({
  requestId: String(index),
  requestStatus: { result: false as const, code, comment },
});

describe("collectBatchResponses", () => {
  propTest(
    "aligns success responses to request order regardless of response order",
    property(
      gen.array(requestType, { minLength: 1, maxLength: 6 }),
      requestData,
      async (types, data, cx) => {
        const requests = toRequests(types, data);
        const responses = types
          .map((_, index) => successResponse(index, data[index] ?? []))
          .reverse();
        cx.collect("ordered-success");
        const result = await Effect.runPromise(
          Effect.result(
            OBSSocket.collectBatchResponses(requests as any, responses)
          )
        );
        expect(result).toMatchObject({
          _tag: "Success",
          success: types.map((_, index) => ({
            index,
            values: data[index] ?? [],
          })),
        });
      }
    )
  );

  propTest(
    "fails on the first failed request in request order even when responses are shuffled",
    property(
      gen.array(requestType, { minLength: 1, maxLength: 6 }),
      gen.int({ min: 0, max: 5 }),
      gen.int({ min: 0, max: 5 }),
      gen.int({ min: 400, max: 699 }),
      async (types, firstChoice, secondChoice, code, cx) => {
        const requests = toRequests(
          types,
          types.map(() => [])
        );
        const first = firstChoice % types.length;
        const second = secondChoice % types.length;
        const failures = new Map([
          [first, `failure-${first}`],
          [second, `failure-${second}`],
        ]);
        const responses = types.map((_, index) => {
          const comment = failures.get(index);
          return comment === undefined
            ? successResponse(index, [index])
            : failureResponse(index, code, comment);
        });
        // Shuffle deterministically by reversing and rotating.
        const shuffled = [...responses.slice(1), responses[0]!];
        const earliest = Math.min(first, second);
        const expectedComment = failures.get(earliest)!;
        cx.collect(failures.size === 1 ? "single-failure" : "two-failures");
        const result = await Effect.runPromise(
          Effect.result(
            OBSSocket.collectBatchResponses(requests as any, shuffled)
          )
        );
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: {
            _tag: "OBSError",
            cause: {
              code,
              message: expectedComment,
              index: earliest,
            },
          },
        });
        if (result._tag === "Failure") {
          expect(result.failure.message).toContain(
            `OBS batch request #${earliest} "${types[earliest]}" failed: Error: ${expectedComment}`
          );
        }
      }
    )
  );

  propTest(
    "fails when a response is missing instead of returning a partial result",
    property(
      gen.array(requestType, { minLength: 1, maxLength: 6 }),
      gen.int({ min: 0, max: 5 }),
      async (types, missingChoice, cx) => {
        const requests = toRequests(
          types,
          types.map(() => [])
        );
        const missing = missingChoice % types.length;
        const responses = types
          .map((_, index) => successResponse(index, [index]))
          .filter((_, index) => index !== missing);
        cx.collect("missing-response");
        const result = await Effect.runPromise(
          Effect.result(
            OBSSocket.collectBatchResponses(requests as any, responses)
          )
        );
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: {
            _tag: "OBSError",
            cause: { index: missing },
          },
        });
        if (result._tag === "Failure") {
          expect(result.failure.message).toContain(
            `OBS batch request #${missing} "${types[missing]}" received no response`
          );
        }
      }
    )
  );
});
