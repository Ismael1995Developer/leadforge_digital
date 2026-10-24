import { afterEach, describe, expect, it } from "vitest";
import {
  EMAIL_TEMPLATE_OVERRIDES_ENV_KEY,
  isEmailTemplateOverridesEnabled,
  parseEmailTemplateOverridesFlag,
  setEmailTemplateOverridesEnabledForTests,
} from "./template-overrides-flag";

afterEach(() => {
  setEmailTemplateOverridesEnabledForTests(undefined);
  delete process.env[EMAIL_TEMPLATE_OVERRIDES_ENV_KEY];
});

describe("parseEmailTemplateOverridesFlag", () => {
  it.each([
    [undefined, false],
    [null, false],
    ["", false],
    ["   ", false],
    ["false", false],
    ["FALSE", false],
    ["0", false],
    ["1", false],
    ["yes", false],
    ["on", false],
    ["enabled", false],
    ["truee", false],
    [" true ", true],
    ["TRUE", true],
    ["true", true],
  ] as const)("%j → %s", (raw, expected) => {
    expect(parseEmailTemplateOverridesFlag(raw)).toBe(expected);
  });
});

describe("isEmailTemplateOverridesEnabled", () => {
  it("default de código é false", () => {
    expect(isEmailTemplateOverridesEnabled()).toBe(false);
  });

  it("env true habilita; demais desabilitam", () => {
    process.env[EMAIL_TEMPLATE_OVERRIDES_ENV_KEY] = "true";
    expect(isEmailTemplateOverridesEnabled()).toBe(true);
    process.env[EMAIL_TEMPLATE_OVERRIDES_ENV_KEY] = "false";
    expect(isEmailTemplateOverridesEnabled()).toBe(false);
    process.env[EMAIL_TEMPLATE_OVERRIDES_ENV_KEY] = "1";
    expect(isEmailTemplateOverridesEnabled()).toBe(false);
  });

  it("override de teste tem prioridade", () => {
    process.env[EMAIL_TEMPLATE_OVERRIDES_ENV_KEY] = "true";
    setEmailTemplateOverridesEnabledForTests(false);
    expect(isEmailTemplateOverridesEnabled()).toBe(false);
  });
});
