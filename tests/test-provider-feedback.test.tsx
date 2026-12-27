import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorCode } from "@qianji/protocol";
import { ProviderAccordionBody } from "../src/components/models/ProviderAccordionBody";
import { checkProviderWithElapsed, type CheckState } from "../src/components/models/modelPageHelpers";
import { providerProblem } from "../src/components/models/providerFeedback";
import { HarnessRpcError } from "../src/lib/harnessClient";
import { configFromHost, harnessProviders, summaryFromHost, type ProviderSummary } from "../src/lib/harnessProviders";
import { harnessRuntimes } from "../src/lib/harnessRuntime";
import { DEFAULT_SETTINGS } from "../src/types";

const stored = {
  api: "openai-compat" as const, id: "sample", name: "Sample",
  baseUrl: "http://127.0.0.1:11434/v1", keySource: "stored" as const,
  models: [{ id: "example" }],
};
const provider = summaryFromHost(stored, []);
const markup = (entry: ProviderSummary, check: CheckState | null) => renderToStaticMarkup(
  <ProviderAccordionBody
    provider={entry} custom config={configFromHost({ ...stored, keySource: entry.keySource })}
    form={DEFAULT_SETTINGS} connecting={false} check={check} hidden={new Set()}
    onConnect={async () => true} onDisconnect={vi.fn()} onCheck={vi.fn()} onVisibility={vi.fn()}
    onModelThinkingChange={vi.fn()} onModelCustomLevelsChange={vi.fn()} onEdit={vi.fn()} onDelete={vi.fn()}
  />,
);
afterEach(() => { vi.restoreAllMocks(); });

describe("checking a saved provider", () => {
  it("rejects key changes when another window has changed the service", async () => {
    const rpc = vi.spyOn(harnessRuntimes, "call").mockResolvedValueOnce({
      providers: [{ ...stored, baseUrl: "http://127.0.0.1:11435/v1" }],
    });
    await expect(harnessProviders.setKey(stored.id, "test-only", configFromHost(stored))).rejects.toThrow("请刷新模型目录");
    expect(rpc.mock.calls).toEqual([["provider.configs"]]);
  });

  it("derives the editable settings and the displayed list from one configuration read", async () => {
    const rpc = vi.spyOn(harnessRuntimes, "call")
      .mockResolvedValueOnce({ providers: [stored] })
      .mockResolvedValueOnce({ models: [] });
    expect(await harnessProviders.catalog()).toEqual({ providers: [provider], configs: [configFromHost(stored)] });
    expect(rpc.mock.calls).toEqual([["provider.configs"], ["model.list", { provider: stored.id }]]);
  });

  it("never presents the cached local selection as an online check", async () => {
    const rpc = vi.spyOn(harnessRuntimes, "call").mockRejectedValueOnce(
      new HarnessRpcError({ code: ErrorCode.MethodNotFound, message: "older host" }),
    );
    const check = await checkProviderWithElapsed(provider);
    expect(check.status).toBe("unknown");
    expect(check.message).toContain("不支持连接测试");
    expect(rpc.mock.calls).toEqual([["provider.check", { id: "sample" }]]);
  });

  it("does not claim the model can chat just because it is listed", async () => {
    const rpc = vi.spyOn(harnessRuntimes, "call").mockResolvedValueOnce({ models: stored.models });
    const check = await checkProviderWithElapsed(provider);
    expect(check.status).toBe("ok");
    expect(check.message).toContain("已获取 1 个模型");
    expect(check.message).toContain("尚未测试对话");
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    { models: [], expected: "部分服务不提供列表" },
    { models: [{ id: "something-else" }], expected: "未找到 1 个已选模型" },
  ])("keeps inconclusive results separate from success ($expected)", async ({ models, expected }) => {
    vi.spyOn(harnessRuntimes, "call").mockResolvedValueOnce({ models });
    const check = await checkProviderWithElapsed(provider);
    expect(check.status).toBe("unknown");
    expect(check.message).toContain(expected);
    expect(markup(provider, check)).not.toContain("models-check-banner ok");
  });

  it("shows an action and HTTP status without echoing a rejected credential", async () => {
    const echo = "example-credential-never-render-this";
    vi.spyOn(harnessRuntimes, "call").mockRejectedValueOnce(new HarnessRpcError({
      code: ErrorCode.ProviderError, message: echo,
      data: { status: 401, message: echo, requestId: echo, code: echo, rawBody: echo },
    }));
    const check = await checkProviderWithElapsed(provider);
    const page = markup(provider, check);
    expect(page).toContain('role="alert"');
    expect(page).toContain("认证失败");
    expect(page).toContain("HTTP 401");
    expect(page).toContain("「更换密钥」");
    expect(page).not.toContain(echo);
    expect(JSON.stringify(check)).not.toContain(echo);
  });

  it("makes a keyless service testable and editable without a fake credential", () => {
    const page = markup(summaryFromHost({ ...stored, keySource: "none" }, []), null);
    expect(page).toContain("测试连接");
    expect(page).toContain("编辑地址与模型");
    expect(page).toContain("添加密钥");
    expect(page).not.toContain("••••");
    expect(page).not.toContain("断开");
  });

  it.each([
    ["HTTP 401", "none", "添加密钥"],
    ["HTTP 401", "environment", "环境变量"],
    ["HTTP 403", "stored", "权限"],
    ["HTTP 404", "stored", "API 地址"],
    ["HTTP 429", "stored", "稍后重试"],
    ["quota exceeded", "stored", "额度"],
    ["ECONNREFUSED", "none", "先启动服务"],
    ["HTTP 503", "stored", "暂时不可用"],
    ["unrecognized", "draft", "核对接口协议"],
  ] as const)("offers guidance for %s (%s)", (message, source, expected) => {
    const echo = "untrusted-upstream-response";
    const feedback = providerProblem(message + " " + echo, source);
    expect(feedback).toContain(expected);
    expect(feedback).not.toContain(echo);
  });
});
