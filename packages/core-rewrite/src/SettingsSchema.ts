import * as Schema from "effect/Schema";

export type SettingsFields = Schema.Struct.Fields;

export type SettingsFieldsType<Fields extends SettingsFields> =
  Schema.Schema.Type<Schema.Struct<Fields>>;

export const makeSettingsSchema = <Fields extends SettingsFields>(
  fields: Fields
): Schema.Schema<SettingsFieldsType<Fields>, unknown, any> =>
  Schema.Struct(fields) as Schema.Schema<
    SettingsFieldsType<Fields>,
    unknown,
    any
  >;
