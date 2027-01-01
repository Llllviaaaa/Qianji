import { useEffect, useRef, useState } from "react";
import { skillClient } from "../../lib/skillClient";
import { describeError } from "../../lib/errors";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import type { Notice } from "./pluginHelpers";

interface Editor {
  request: number;
  path: string;
  cwd: string;
  document?: { original: string; content: string };
}

export function useSkillEditor(cwd: string, notify: (notice: Notice) => void) {
  const serial = useRef(0);
  const [state, setState] = useState<Editor | null>(null);
  const [pending, setPending] = useState<{ path: string | null } | null>(null);
  const editor = state?.cwd === cwd ? state : null;
  const doc = editor?.document;

  useEffect(() => () => { serial.current++; }, [cwd]);

  async function load(path: string | null) {
    const request = ++serial.current;
    setPending(null);
    if (!path) {
      setState(null);
      return;
    }
    setState({ request, path, cwd });
    try {
      const read = await skillClient.read({ path, cwd });
      if (request !== serial.current) return;
      if (read.path.replace(/\\/g, "/") !== path.replace(/\\/g, "/")) {
        throw new Error("返回的技能路径不一致，已停止编辑，请刷新技能列表。");
      }
      setState({ request, path, cwd, document: { original: read.content, content: read.content } });
    } catch (err) {
      if (request !== serial.current) return;
      setState(null);
      notify({ kind: "error", text: describeError(err) });
    }
  }

  function switchTo(path: string | null) {
    if (doc && doc.original !== doc.content) setPending({ path });
    else void load(path);
  }

  return {
    path: editor?.path,
    loading: !doc,
    dirty: !!doc && doc.original !== doc.content,
    content: doc?.content ?? "",
    switchTo,
    update: (content: string) => {
      if (editor && doc) setState({ ...editor, document: { ...doc, content } });
    },
    saveInput: (path: string) => {
      if (!editor || !doc || path !== editor.path || serial.current !== editor.request) return null;
      return { request: editor.request, payload: { cwd, path, content: doc.content } };
    },
    finish: (path: string, request?: number) => {
      if (editor?.path === path && (request ?? editor.request) === serial.current) void load(null);
    },
    dialog: pending && (
      <Dialog open title="技能文档还没保存" onOpenChange={() => setPending(null)}
        footer={<>
          <Button onClick={() => setPending(null)}>继续编辑</Button>
          <Button variant="danger" onClick={() => void load(pending.path)}>放弃修改</Button>
        </>}>
        离开会丢失对 {editor?.path} 的修改。
      </Dialog>
    ),
  };
}
