import { describe, expect, it } from "vitest";
import { explanationBadge } from "@/lib/alerts/explanations";

describe("explanationBadge (D-054)", () => {
  it("otwarty bez wyjaśnienia: zachęta, z wyjaśnieniem: wyjaśnione, zamknięty: zamknięty", () => {
    expect(explanationBadge({ status: "open", body: null }).label).toBe("możesz wyjaśnić");
    expect(explanationBadge({ status: "open", body: "Paragon u mnie." }).tone).toBe("ok");
    expect(explanationBadge({ status: "closed", body: "Paragon u mnie." }).label).toBe("zamknięty");
  });
});
