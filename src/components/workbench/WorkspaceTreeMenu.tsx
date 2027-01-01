import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronsDownUp, Ellipsis, FilePlus2, FolderPlus, RefreshCw } from "lucide-react";
import { WorkbenchMenu } from "../../builtin-plugins/core-workbench/WorkbenchMenu";
import { agent } from "../../lib/agent";
import { describeError } from "../../lib/errors";
import { useWorkbenchStore } from "../../store/workbenchStore";
import { Button, Dialog, Input } from "../ui";

interface TreeMenuProps {
  cwd: string;
  onRefresh: () => void;
  onCollapse?: () => void;
  onCreated: (name: string, directory: boolean) => void;
}

export function WorkspaceTreeMenu({ cwd, onRefresh, onCollapse, onCreated }: TreeMenuProps) {
  const [kind, setKind] = useState<"file" | "folder" | null>(null);
  return <>
    <button type="button" className="pid-wb-icon-btn" title="新建文件" aria-label="新建文件"
      onClick={() => setKind("file")}><FilePlus2 size={15} /></button>
    <WorkbenchMenu label="文件树操作" className="pid-wb-icon-btn" trigger={<Ellipsis size={16} />}>
      <button type="button" onClick={() => setKind("folder")}><FolderPlus size={15} />新建文件夹</button>
      <hr />
      <button type="button" onClick={onRefresh}><RefreshCw size={15} />刷新目录</button>
      <button type="button" onClick={onCollapse} disabled={!onCollapse}><ChevronsDownUp size={15} />折叠全部</button>
    </WorkbenchMenu>
    {kind && <NewEntry key={cwd} cwd={cwd} directory={kind === "folder"}
      onClose={() => setKind(null)} onCreated={onCreated} />}
  </>;
}

function NewEntry({ cwd, directory, onClose, onCreated }: Pick<TreeMenuProps, "cwd" | "onCreated"> & {
  directory: boolean;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const label = directory ? "文件夹名称" : "文件名";
  useEffect(() => { input.current?.focus(); }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !name.trim()) return;
    const scope = useWorkbenchStore.getState().sessionScope;
    setBusy(true);
    setError("");
    try {
      await agent.createWorkspaceEntry(cwd, name, directory);
      void client.invalidateQueries({ queryKey: ["workbench-dir", cwd] });
      void client.invalidateQueries({ queryKey: ["workbench-search", cwd] });
      if (scope === useWorkbenchStore.getState().sessionScope && input.current?.isConnected) {
        onClose();
        onCreated(name, directory);
      }
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
      input.current?.select();
    }
  }
  return <Dialog open containFocus className="qj-new-entry" title={directory ? "新建文件夹" : "新建文件"}
    description={cwd} onOpenChange={open => { if (!open && !busy) onClose(); }}
    footer={<>
      <Button disabled={busy} onClick={onClose}>取消</Button>
      <Button variant="primary" disabled={busy || !name.trim()} form={id} type="submit">{busy ? "创建中…" : "创建"}</Button>
    </>}>
    <form id={id} onSubmit={e => void submit(e)}>
      <label htmlFor={id + "-name"}>{label}</label>
      <Input ref={input} id={id + "-name"} value={name} readOnly={busy}
        placeholder={directory ? "例如 assets" : "例如 notes.md"}
        aria-invalid={Boolean(error)} onChange={e => { setName(e.target.value); setError(""); }} />
      {error && <span role="alert">{error}</span>}
    </form>
  </Dialog>;
}
