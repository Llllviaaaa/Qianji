import { useEffect, useRef } from "react";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, bracketMatching, defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { useWorkbenchStore, type OpenWorkbenchFile } from "../../store/workbenchStore";

const languageCache = new Map<string, Extension>();

function languageKeyForPath(filePath: string): string {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  switch (ext) {
    case "ts":
    case "mts":
    case "cts":
      return "ts";
    case "tsx":
      return "tsx";
    case "js":
    case "mjs":
    case "cjs":
      return "js";
    case "jsx":
      return "jsx";
    case "json":
    case "jsonc":
      return "json";
    case "md":
    case "mdx":
    case "markdown":
      return "md";
    case "css":
    case "scss":
    case "less":
      return "css";
    case "html":
    case "htm":
    case "vue":
      return "html";
    case "py":
      return "py";
    case "rs":
      return "rs";
    case "go":
      return "go";
    case "c":
    case "h":
    case "cc":
    case "cpp":
    case "cxx":
    case "hpp":
      return "cpp";
    case "java":
      return "java";
    case "php":
      return "php";
    case "sql":
      return "sql";
    case "xml":
    case "svg":
      return "xml";
    case "yml":
    case "yaml":
    case "toml":
      return "yaml";
    default:
      return "";
  }
}

async function loadLanguageExtension(filePath: string): Promise<Extension> {
  const key = languageKeyForPath(filePath);
  if (!key) return [];
  const cached = languageCache.get(key);
  if (cached) return cached;

  let ext: Extension = [];
  switch (key) {
    case "ts": {
      const { javascript } = await import("@codemirror/lang-javascript");
      ext = javascript({ typescript: true });
      break;
    }
    case "tsx": {
      const { javascript } = await import("@codemirror/lang-javascript");
      ext = javascript({ typescript: true, jsx: true });
      break;
    }
    case "js": {
      const { javascript } = await import("@codemirror/lang-javascript");
      ext = javascript();
      break;
    }
    case "jsx": {
      const { javascript } = await import("@codemirror/lang-javascript");
      ext = javascript({ jsx: true });
      break;
    }
    case "json": {
      const { json } = await import("@codemirror/lang-json");
      ext = json();
      break;
    }
    case "md": {
      const { markdown } = await import("@codemirror/lang-markdown");
      ext = markdown();
      break;
    }
    case "css": {
      const { css } = await import("@codemirror/lang-css");
      ext = css();
      break;
    }
    case "html": {
      const { html } = await import("@codemirror/lang-html");
      ext = html();
      break;
    }
    case "py": {
      const { python } = await import("@codemirror/lang-python");
      ext = python();
      break;
    }
    case "rs": {
      const { rust } = await import("@codemirror/lang-rust");
      ext = rust();
      break;
    }
    case "go": {
      const { go } = await import("@codemirror/lang-go");
      ext = go();
      break;
    }
    case "cpp": {
      const { cpp } = await import("@codemirror/lang-cpp");
      ext = cpp();
      break;
    }
    case "java": {
      const { java } = await import("@codemirror/lang-java");
      ext = java();
      break;
    }
    case "php": {
      const { php } = await import("@codemirror/lang-php");
      ext = php();
      break;
    }
    case "sql": {
      const { sql } = await import("@codemirror/lang-sql");
      ext = sql();
      break;
    }
    case "xml": {
      const { xml } = await import("@codemirror/lang-xml");
      ext = xml();
      break;
    }
    case "yaml": {
      const { yaml } = await import("@codemirror/lang-yaml");
      ext = yaml();
      break;
    }
  }
  languageCache.set(key, ext);
  return ext;
}

const CM_TOKEN_COLOR_MAP: Readonly<Record<string, string>> = {
  "#708": "var(--qj-cm-keyword)",
  "#a11": "var(--qj-cm-string)",
  "#e40": "var(--qj-cm-string)",
  "#164": "var(--qj-cm-number)",
  "#219": "var(--qj-cm-def)",
  "#00f": "var(--qj-cm-def)",
  "#30a": "var(--qj-cm-def)",
  "#00c": "var(--qj-cm-def)",
  "#085": "var(--qj-cm-type)",
  "#167": "var(--qj-cm-type)",
  "#256": "var(--qj-cm-type)",
  "#404740": "var(--qj-cm-comment)",
  "#940": "var(--qj-cm-comment)",
  "#f00": "var(--qj-status-danger)",
};

const qianjiHighlightStyle = HighlightStyle.define(
  defaultHighlightStyle.specs.map((spec) => {
    const color = typeof spec.color === "string" ? CM_TOKEN_COLOR_MAP[spec.color] : undefined;
    return color !== undefined ? { ...spec, color } : spec;
  }),
);

const editorTheme = EditorView.theme({
  "&": {
    height: "100%",
    fontSize: "var(--qj-fs-sm)",
    backgroundColor: "transparent",
    color: "var(--text)",
  },
  ".cm-scroller": {
    fontFamily: "var(--font-mono, 'JetBrains Mono Variable', Consolas, monospace)",
    lineHeight: "2",
    overflow: "auto",
  },
  ".cm-content": { padding: "12px 0 28px" },
  ".cm-gutters": {
    backgroundColor: "transparent",
    color: "var(--text-3)",
    borderRight: "none",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "var(--panel-soft)",
    color: "var(--text-2)",
  },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in srgb, var(--panel-soft) 65%, transparent)",
  },
  "&.cm-focused .cm-selectionBackground, ::selection": {
    backgroundColor: "color-mix(in srgb, var(--accent) 24%, transparent)",
  },
  ".cm-cursor": {
    borderLeftColor: "var(--text)",
  },
});

const typeNames: Record<string, string> = {
  ts: "TypeScript", tsx: "TypeScript JSX", js: "JavaScript", jsx: "JavaScript JSX", css: "CSS", html: "HTML",
  md: "Markdown", json: "JSON", py: "Python", rs: "Rust", go: "Go", cpp: "C/C++", java: "Java", php: "PHP",
  sql: "SQL", xml: "XML", yaml: "YAML",
};

export interface CodeMirrorSurfaceProps {
  cwd: string;
  file: OpenWorkbenchFile;
  onSave: () => void;
}

export default function CodeMirrorSurface({ cwd, file, onSave }: CodeMirrorSurfaceProps) {
  const lineCount = useRef<HTMLSpanElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const langCompartmentRef = useRef(new Compartment());
  const readOnlyCompartmentRef = useRef(new Compartment());
  const activePathRef = useRef(file.path);
  const activeCwdRef = useRef(file.cwd || cwd);
  const lastEmittedDocRef = useRef(file.content);
  const onSaveRef = useRef(onSave);

  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;
    const counter = lineCount.current;
    const langCompartment = langCompartmentRef.current;
    const readOnlyCompartment = readOnlyCompartmentRef.current;
    const effectiveCwd = file.cwd || cwd;
    activePathRef.current = file.path;
    activeCwdRef.current = effectiveCwd;
    lastEmittedDocRef.current = file.content;

    const initialLang = languageCache.get(languageKeyForPath(file.path)) ?? [];

    const state = EditorState.create({
      doc: file.content,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        bracketMatching(),
        highlightSelectionMatches(),
        syntaxHighlighting(qianjiHighlightStyle, { fallback: true }),
        editorTheme,
        langCompartment.of(initialLang),
        readOnlyCompartment.of(EditorState.readOnly.of(file.truncated)),
        keymap.of([
          {
            key: "Mod-s",
            run: () => {
              onSaveRef.current();
              return true;
            },
          },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          if (counter) counter.textContent = update.state.doc.lines.toLocaleString();
          const nextText = update.state.doc.toString();
          lastEmittedDocRef.current = nextText;
          useWorkbenchStore.getState().updateFileContent(
            activePathRef.current,
            nextText,
            activeCwdRef.current,
          );
        }),
      ],
    });

    const view = new EditorView({ state, parent: container });
    viewRef.current = view;
    if (counter) counter.textContent = state.doc.lines.toLocaleString();

    let cancelled = false;
    void loadLanguageExtension(file.path).then((ext) => {
      if (cancelled || viewRef.current !== view) return;
      view.dispatch({
        effects: langCompartment.reconfigure(ext),
      });
    });

    return () => {
      cancelled = true;
      view.destroy();
      viewRef.current = null;
    };
    // Re-create view when switching file identity (cwd + path); incremental edits stay in the same view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cwd, file.cwd, file.path]);

  // Sync external content reloads without re-serializing on normal user keystrokes.
  useEffect(() => {
    if (file.content === lastEmittedDocRef.current) return;
    const view = viewRef.current;
    if (!view) return;
    const currentText = view.state.doc.toString();
    lastEmittedDocRef.current = file.content;
    if (currentText !== file.content) {
      view.dispatch({
        changes: { from: 0, to: currentText.length, insert: file.content },
      });
    }
  }, [file.content]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartmentRef.current.reconfigure(EditorState.readOnly.of(file.truncated)),
    });
  }, [file.truncated]);

  // Scroll to target line when opened from AI `sidebar_open` or file links (including repeated clicks).
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !file.line || file.line < 1) return;
    const clampedLine = Math.min(file.line, view.state.doc.lines);
    const lineInfo = view.state.doc.line(clampedLine);
    view.dispatch({
      selection: { anchor: lineInfo.from },
      effects: EditorView.scrollIntoView(lineInfo.from, { y: "center" }),
    });
  }, [cwd, file.cwd, file.line, file.lineNonce, file.path]);

  return <div className="qj-code-editor">
    <div ref={hostRef} className="pid-wb-cm-host" />
    <footer className="qj-code-status">
      <span>{typeNames[languageKeyForPath(file.path)] || "纯文本"}</span>
      <span><span ref={lineCount} /> 行{file.truncated && "（截断）"}</span>
      <span title="文本编辑编码">UTF-8</span>
    </footer>
  </div>;
}
