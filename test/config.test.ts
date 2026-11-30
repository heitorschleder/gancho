import { describe, expect, it } from "vitest";
import { ConfigError, parseConfig } from "../src/config.js";

describe("parseConfig", () => {
  it("has loopback defaults and capture-only mode", () => {
    expect(parseConfig([], {})).toEqual({
      host: "127.0.0.1",
      port: 9000,
      target: undefined,
      mode: "proxy",
      respondStatus: 200,
      secret: undefined,
      capacity: 500,
      timeoutMs: 10_000,
      allowedHosts: [],
    });
  });

  it("reads the environment", () => {
    const config = parseConfig([], {
      GANCHO_PORT: "9100",
      GANCHO_HOST: "0.0.0.0",
      GANCHO_TARGET: "http://localhost:3000/api",
      GANCHO_MODE: "ack",
      GANCHO_SECRET: "whsec_abc",
    });
    expect(config.port).toBe(9100);
    expect(config.host).toBe("0.0.0.0");
    expect(config.target?.href).toBe("http://localhost:3000/api");
    expect(config.mode).toBe("ack");
    expect(config.secret).toBe("whsec_abc");
  });

  it("lets flags win over the environment, in both --flag value and --flag=value forms", () => {
    const config = parseConfig(["--port", "9200", "--respond=503", "--capacity", "10", "--timeout", "250"], {
      GANCHO_PORT: "9100",
    });
    expect(config.port).toBe(9200);
    expect(config.respondStatus).toBe(503);
    expect(config.capacity).toBe(10);
    expect(config.timeoutMs).toBe(250);
  });

  it("treats an empty environment value as unset", () => {
    expect(parseConfig([], { GANCHO_TARGET: "", GANCHO_SECRET: "" })).toMatchObject({
      target: undefined,
      secret: undefined,
    });
  });

  it.each([
    [["--respond", "99"], "--respond"],
    [["--respond", "abc"], "--respond"],
    [["--port", "70000"], "--port"],
    [["--target", "ftp://example.test"], "--target"],
    [["--target", "not a url"], "--target"],
    [["--mode", "mirror"], "--mode"],
    [["--capacity", "0"], "--capacity"],
    [["--timeout", "-1"], "--timeout"],
    [["--colour", "blue"], "--colour"],
    [["--port"], "--port"],
  ])("refuses %j naming the flag", (argv, flag) => {
    expect(() => parseConfig(argv, {})).toThrow(ConfigError);
    expect(() => parseConfig(argv, {})).toThrow(flag);
  });

  it("refuses a target with credentials in it", () => {
    expect(() => parseConfig(["--target", "http://user:pass@localhost:3000"], {})).toThrow("--target");
  });
});
