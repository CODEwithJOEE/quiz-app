import { describe, it, expect } from "vitest";
import { loginErrorKey } from "./authErrors";

describe("loginErrorKey", () => {
  it.each([
    [{ code: "invalid_credentials", message: "Invalid login credentials" }, "invalid"],
    [{ message: "Invalid login credentials" }, "invalid"],
    [{ code: "user_banned", message: "User is banned" }, "banned"],
    [{ status: 429, message: "x" }, "rateLimited"],
    [{ code: "over_request_rate_limit" }, "rateLimited"],
    [{ message: "Failed to fetch" }, "network"],
    [{ message: "something odd", code: "weird" }, "generic"],
  ])("%j -> %s", (err, key) => expect(loginErrorKey(err)).toBe(key));
});
