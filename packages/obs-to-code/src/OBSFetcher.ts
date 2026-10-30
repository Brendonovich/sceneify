import OBSWebSocket from "obs-websocket-js";

/**
 * Configuration for connecting to OBS.
 */
export interface OBSConnectionConfig {
  url: string;
  password?: string;
}

/**
 * Represents an OBS input with its settings and filters.
 */
export interface OBSInput {
  name: string;
  kind: string;
  settings: Record<string, unknown>;
  filters: OBSFilter[];
}

/**
 * Represents an OBS filter.
 */
export interface OBSFilter {
  name: string;
  kind: string;
  settings: Record<string, unknown>;
  enabled: boolean;
  index: number;
}

/**
 * Represents a scene item (input reference in a scene).
 */
export interface OBSSceneItem {
  sceneItemId: number;
  sourceName: string;
  sourceKind: string;
  sceneItemEnabled: boolean;
  sceneItemLocked: boolean;
  sceneItemIndex: number;
  transform: OBSSceneItemTransform;
}

/**
 * Transform properties for a scene item.
 */
export interface OBSSceneItemTransform {
  positionX?: number;
  positionY?: number;
  scaleX?: number;
  scaleY?: number;
  rotation?: number;
  cropTop?: number;
  cropBottom?: number;
  cropLeft?: number;
  cropRight?: number;
}

/**
 * Represents an OBS scene with its items.
 */
export interface OBSScene {
  name: string;
  filters: OBSFilter[];
  items: OBSSceneItem[];
}

/**
 * Complete OBS data structure.
 */
export interface OBSData {
  inputs: OBSInput[];
  scenes: OBSScene[];
}

type JsonRecord = Record<string, unknown>;

function isJsonRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readField(
  value: unknown,
  field: string,
  type: "string"
): string;
function readField(
  value: unknown,
  field: string,
  type: "number"
): number;
function readField(
  value: unknown,
  field: string,
  type: "boolean"
): boolean;
function readField(
  value: unknown,
  field: string,
  type: "string" | "number" | "boolean"
): string | number | boolean {
  if (!isJsonRecord(value)) {
    throw new TypeError(`Invalid OBS response field "${field}"`);
  }
  const fieldValue = value[field];
  switch (type) {
    case "string":
      if (typeof fieldValue === "string") return fieldValue;
      break;
    case "number":
      if (typeof fieldValue === "number") return fieldValue;
      break;
    case "boolean":
      if (typeof fieldValue === "boolean") return fieldValue;
      break;
  }
  throw new TypeError(`Invalid OBS response field "${field}"`);
}

function readOptionalNumber(value: unknown, field: string): number | undefined {
  if (!isJsonRecord(value)) {
    throw new TypeError("Invalid OBS transform response");
  }
  const fieldValue = value[field];
  if (fieldValue === undefined || fieldValue === null) return undefined;
  if (typeof fieldValue !== "number") {
    throw new TypeError(`Invalid OBS response field "${field}"`);
  }
  return fieldValue;
}

export function readSceneItemTransform(
  value: unknown
): OBSSceneItemTransform {
  const positionX = readOptionalNumber(value, "positionX");
  const positionY = readOptionalNumber(value, "positionY");
  const scaleX = readOptionalNumber(value, "scaleX");
  const scaleY = readOptionalNumber(value, "scaleY");
  const rotation = readOptionalNumber(value, "rotation");
  const cropTop = readOptionalNumber(value, "cropTop");
  const cropBottom = readOptionalNumber(value, "cropBottom");
  const cropLeft = readOptionalNumber(value, "cropLeft");
  const cropRight = readOptionalNumber(value, "cropRight");

  return {
    ...(positionX !== undefined && { positionX }),
    ...(positionY !== undefined && { positionY }),
    ...(scaleX !== undefined && { scaleX }),
    ...(scaleY !== undefined && { scaleY }),
    ...(rotation !== undefined && { rotation }),
    ...(cropTop !== undefined && { cropTop }),
    ...(cropBottom !== undefined && { cropBottom }),
    ...(cropLeft !== undefined && { cropLeft }),
    ...(cropRight !== undefined && { cropRight }),
  };
}

export const readOBSString = (value: unknown, field: string): string =>
  readField(value, field, "string");

export const readOBSNumber = (value: unknown, field: string): number =>
  readField(value, field, "number");

export const readOBSBoolean = (value: unknown, field: string): boolean =>
  readField(value, field, "boolean");

/**
 * Fetches all relevant data from OBS via WebSocket.
 */
export class OBSFetcher {
  private ws: OBSWebSocket;

  constructor() {
    this.ws = new OBSWebSocket();
  }

  /**
   * Connects to OBS and fetches all data.
   */
  async fetchAllData(config: OBSConnectionConfig): Promise<OBSData> {
    try {
      await this.ws.connect(config.url, config.password);

      const [inputs, scenes] = await Promise.all([
        this.fetchInputs(),
        this.fetchScenes(),
      ]);

      return {
        inputs,
        scenes,
      };
    } finally {
      this.ws.disconnect();
    }
  }

  /**
   * Fetches all inputs with their settings and filters.
   */
  private async fetchInputs(): Promise<OBSInput[]> {
    const { inputs } = await this.ws.call("GetInputList");

    const inputsWithDetails = await Promise.all(
      inputs.map(async (input) => {
        const inputName = readOBSString(input, "inputName");
        const [settingsResult, filters] = await Promise.all([
          this.ws.call("GetInputSettings", {
            inputName,
          }),
          this.fetchFilters(inputName),
        ]);

        return {
          name: inputName,
          kind: readOBSString(input, "inputKind"),
          settings: settingsResult.inputSettings,
          filters,
        };
      })
    );

    return inputsWithDetails;
  }

  /**
   * Fetches all scenes with their items.
   */
  private async fetchScenes(): Promise<OBSScene[]> {
    const { scenes } = await this.ws.call("GetSceneList");

    const scenesWithItems = await Promise.all(
      scenes.map(async (scene) => {
        const sceneName = readOBSString(scene, "sceneName");
        const [{ sceneItems }, filters] = await Promise.all([
          this.ws.call("GetSceneItemList", {
            sceneName,
          }),
          this.fetchFilters(sceneName),
        ]);

        const items = await Promise.all(
          sceneItems.map(async (item) => {
            const sceneItemId = readOBSNumber(item, "sceneItemId");
            const { sceneItemTransform } = await this.ws.call(
              "GetSceneItemTransform",
              {
                sceneName,
                sceneItemId,
              }
            );

            return {
              sceneItemId,
              sourceName: readOBSString(item, "sourceName"),
              sourceKind: readOBSString(item, "sourceKind"),
              sceneItemEnabled: readOBSBoolean(item, "sceneItemEnabled"),
              sceneItemLocked: readOBSBoolean(item, "sceneItemLocked"),
              sceneItemIndex: readOBSNumber(item, "sceneItemIndex"),
              transform: readSceneItemTransform(sceneItemTransform),
            };
          })
        );

        // Sort items by index
        items.sort((a, b) => a.sceneItemIndex - b.sceneItemIndex);

        return {
          name: sceneName,
          filters,
          items,
        };
      })
    );

    return scenesWithItems;
  }

  private async fetchFilters(sourceName: string): Promise<OBSFilter[]> {
    const { filters } = await this.ws.call("GetSourceFilterList", {
      sourceName,
    });

    return Promise.all(
      filters.map(async (filter) => {
        const filterName = readOBSString(filter, "filterName");
        const filterSettings = await this.ws.call("GetSourceFilter", {
          sourceName,
          filterName,
        });

        return {
          name: filterName,
          kind: readOBSString(filter, "filterKind"),
          settings: filterSettings.filterSettings,
          enabled: readOBSBoolean(filter, "filterEnabled"),
          index: readOBSNumber(filter, "filterIndex"),
        };
      })
    );
  }
}
