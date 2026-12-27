import type { ProviderSummary } from "../../lib/harnessProviders";
import { inferLlmErrorFromMessage, isQuotaOrBillingError } from "../../lib/llmError";
import type { UiLlmError } from "../../types";

type KeySource = ProviderSummary["keySource"];

// Server messages, request IDs and response bodies can echo the supplied
// secret. Only return our own text and a numeric HTTP status to the view.
export function providerProblem(
  message: string,
  source: KeySource | "draft",
  error?: UiLlmError,
): string {
  const problem = error ?? inferLlmErrorFromMessage({ content: message, isError: true }) ?? { message };
  const http = /\bHTTP\s+(\d{3})\b/i.exec(message);
  const status = problem.status ?? (http ? Number(http[1]) : undefined);
  const reason = [problem.code, problem.errorType, problem.message].join(" ");
  if (status === 402 || isQuotaOrBillingError(problem)) return "余额或配额不足。请在服务商处核对账户额度。";
  if (status === 403) return "服务商拒绝访问。请确认密钥有读取模型列表的权限。";
  if (status === 401 || problem.kind === "auth" || /invalid.api.key|unauthori[sz]ed|missing.api.key/i.test(reason)) {
    if (source === "environment") return "认证失败。请核对环境变量中的密钥，重启千机后再测试。";
    if (source === "none") return "认证失败。请点「添加密钥」，保存后再测试。";
    if (source === "stored") return "认证失败。请点「更换密钥」，保存后再测试。";
    return "认证失败。请核对 API 密钥和服务商地址后重试。";
  }
  if (status === 404 || status === 405) return "找不到模型列表接口。请核对 API 地址和协议，或手动填写模型 ID。";
  if (status === 429 || problem.kind === "rate-limit") return "请求过于频繁。请稍后重试。";
  if (problem.kind === "network" || status === 408 || /timed? ?out|ENOTFOUND|ECONN|fetch failed|network|无法连接|超时/i.test(reason)) {
    return "无法连接服务。请核对地址和网络，使用本地模型时请先启动服务。";
  }
  if ((status ?? 0) >= 500 || problem.kind === "server" || problem.kind === "overloaded") {
    return "模型服务暂时不可用。请稍后重试或改用其他服务商。";
  }
  if (/服务地址已变化|re-enter the api key/i.test(reason)) return "服务地址已变化。请刷新模型目录，核对地址后重新输入密钥。";
  if (/no secret store|does not run key commands/i.test(reason)) return "无法保存此密钥。可用 $MODEL_API_KEY 这样的写法引用已设置的环境变量。";
  if (/already exists/i.test(reason)) return "提供商 ID 已存在。请更换 ID 或编辑原有提供商。";
  if (/unsupported protocol/i.test(reason)) return "当前后台不支持此接口协议。请核对服务商要求的协议。";
  return "请核对接口协议、API 地址和密钥后重试。";
}
