import { Globe, Undo2 } from "lucide-react";
import { SlotFactoryHost } from "@qianji/client-slots";
import { useWorkbenchPaneAvailable } from "../../kernel/runtime/featureSlotQueries";
import { useWorkbenchStore } from "../../store/workbenchStore";

interface Props {
  cwd: string;
  paths: string[];
  session: boolean;
  onRestore: (paths: string[], session: boolean) => Promise<void>;
}

export function ReviewFooter({ cwd, paths, session, onRestore }: Props) {
  const preview = useWorkbenchPaneAvailable("preview");
  return (
    <footer className="qj-review-footer">
      {paths.length > 0 && <button type="button" className="pid-wb-btn" title="选择要撤销的未暂存改动"
        onClick={() => void onRestore(paths, session)}>
        <Undo2 size={15} />撤销改动
      </button>}
      <span className="qj-review-spacer" />
      <SlotFactoryHost factoryKey="host.shell.gitAction" occurrenceKey={cwd} props={{ cwd }} />
      {preview && <button type="button" className="pid-wb-btn primary" onClick={() => useWorkbenchStore.getState().openPreview()}>
        <Globe size={15} />打开预览
      </button>}
    </footer>
  );
}
