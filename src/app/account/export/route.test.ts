import { describe, expect, it, vi } from "vitest";

const accountExportResponse = vi.fn<(request: Request) => Promise<Response>>(
  async () => new Response("{}"),
);
vi.mock("@/lib/account/exportRoute", () => ({
  accountExportResponse: (request: Request) => accountExportResponse(request),
}));

const { GET } = await import("./route");

describe("GET /account/export", () => {
  it("hands the request to accountExportResponse", async () => {
    const request = new Request("http://localhost/account/export");
    const response = await GET(request);
    expect(accountExportResponse).toHaveBeenCalledWith(request);
    expect(await response.text()).toBe("{}");
  });
});
