import { useRef, useState } from "react";
import { GitBranch } from "lucide-react";
import { errorMessage } from "@qianji/protocol";
import { callHostRpc, showToast, useFrontendService } from "@qianji/client";
import { Button, Dialog, DialogSection } from "@qianji/client-primitives";
import { CREATE_FORK, PREVIEW_FORK, type ForkPreview, type ForkResult } from "./shared.ts";

function describe(error: unknown) {
  const message = errorMessage(error);
  if (/not a git repository/i.test(message)) return "当前目录不在 Git 仓库中。";
  return message;
}

export function WorktreeFork({ sessionFile, seq }: { sessionFile: string; seq: number }) {
  const service = useFrontendService("sessionService");
  const [open, setOpen] = useState(false);
  const [copy, setCopy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [preview, setPreview] = useState<ForkPreview | null>(null);
  const [problem, setProblem] = useState("");
  const request = useRef(0);
  if (!service) return null;

  const from = { sessionId: sessionFile.slice("harness:".length), seq };
  const inspect = async () => {
    const id = ++request.current;
    setOpen(true);
    setCopy(false);
    setPreview(null);
    setProblem("");
    try {
      const next = await callHostRpc<ForkPreview>(PREVIEW_FORK, from);
      if (request.current === id) setPreview(next);
    } catch (error) {
      if (request.current === id) setProblem(describe(error));
    }
  };

  const create = async () => {
    if (creating || !preview || service.getSnapshot().sessionFile !== sessionFile) return;
    setCreating(true);
    let result: ForkResult;
    try {
      result = await callHostRpc<ForkResult>(CREATE_FORK, { ...from, copy, revision: preview.revision });
    } catch (error) {
      setCreating(false);
      setPreview(null);
      setProblem(describe(error));
      return;
    }
    setCreating(false);
    setOpen(false);
    try {
      if (service.getSnapshot().sessionFile === sessionFile) {
        await service.switchSession(result.cwd, `harness:${result.sessionId}`);
      } else {
        await service.refreshSessions();
      }
      showToast(`已从此回复分叉到 ${result.branch}，原目录保持不变。`, "success");
    } catch (error) {
      showToast(`已创建 ${result.cwd}，打开会话失败。${describe(error)}`, "warning");
    }
  };

  return (
    <>
      <button type="button" className="dshc-action" title="从此回复分叉到新工作树" aria-label="从此回复分叉到新工作树"
        onClick={() => void inspect()}>
        <GitBranch size={15} strokeWidth={1.4} />
      </button>
      <Dialog
        open={open}
        title="分叉到新工作树"
        description="新会话保留截至这条回复的对话。代码以当前提交为起点，不会回退到当时的文件版本。"
        onOpenChange={(next) => { if (!creating) setOpen(next); }}
        hideCloseButton={creating}
        footer={<>
          <Button variant="ghost" disabled={creating} onClick={() => setOpen(false)}>取消</Button>
          {problem
            ? <Button onClick={() => void inspect()}>重新预览</Button>
            : <Button variant="primary" disabled={creating || !preview} onClick={() => void create()}>
              {creating ? "正在创建…" : "创建并打开"}
            </Button>}
        </>}
      >
        <DialogSection>
          {problem && <div role="alert" style={{ overflowWrap: "anywhere", color: "var(--qj-status-danger)" }}>{problem}</div>}
          {!problem && !preview && <div role="status">正在检查 Git 工作区…</div>}
          {preview && <>
            <div>当前提交 <code>{preview.head.slice(0, 10)}</code> · 原目录保持不变</div>
            {preview.count > 0 ? <>
              <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input type="checkbox" checked={copy} disabled={creating || Boolean(preview.reason)}
                  onChange={event => setCopy(event.currentTarget.checked)} />
                同时复制当前未提交的更改（{preview.count} 个文件）
              </label>
              <div style={{ color: "var(--qj-text-secondary)", fontSize: 13 }}>
                {preview.reason ?? "包括整个仓库的暂存、未暂存和未跟踪文件。忽略文件不会复制，勾选前请检查是否含有敏感信息。"}
              </div>
              <details>
                <summary>查看文件清单</summary>
                <div style={{ maxHeight: "24vh", overflow: "auto", fontFamily: "var(--qj-font-mono)", fontSize: 12 }}>
                  {preview.files.map(file => <div key={file.path} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                    {file.status}  {file.path}
                  </div>)}
                  {preview.files.length < preview.count && <div>仅显示前 {preview.files.length} 项。</div>}
                </div>
              </details>
            </> : <div>没有未提交的更改。</div>}
            <div style={{ color: "var(--qj-text-secondary)", fontSize: 13 }}>新会话不会沿用原会话的临时授权或自动执行目标。</div>
          </>}
        </DialogSection>
      </Dialog>
    </>
  );
}
