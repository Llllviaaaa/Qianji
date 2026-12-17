/** Images in group chats: reading the ones you add, the strip before sending, and those in messages. */
import { useEffect, useState, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { X } from "lucide-react";
import { useBotRpcService } from "@qianji/client";
import {
  BOT_GROUP_IMAGE_BYTES, BOT_GROUP_IMAGE_LIMIT, BOT_GROUP_IMAGE_TYPES,
  type BotGroupImage, type BotGroupImageUpload,
} from "@qianji/protocol";
import { readBlobAsBase64 } from "./botComposerAttachments";

/** The images among these files, checked, up to what one message may still take. */
export async function readGroupImages(
  files: readonly File[],
  room: number,
  onError: (message: string) => void,
): Promise<BotGroupImageUpload[]> {
  const read: BotGroupImageUpload[] = [];
  for (const file of files) {
    if (!(BOT_GROUP_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      onError(`「${file.name || "文件"}」不是 PNG、JPEG、GIF 或 WebP 图片，已跳过`);
      continue;
    }
    if (file.size > BOT_GROUP_IMAGE_BYTES) {
      onError(`「${file.name || "图片"}」超过 ${Math.round(BOT_GROUP_IMAGE_BYTES / 1024 / 1024)} MB，已跳过`);
      continue;
    }
    if (read.length >= room) {
      onError(`一条消息最多 ${BOT_GROUP_IMAGE_LIMIT} 张图片`);
      break;
    }
    read.push({ mimeType: file.type, data: await readBlobAsBase64(file), ...(file.name ? { name: file.name } : {}) });
  }
  return read;
}

const dataUrl = (image: { mimeType: string; data: string }) => `data:${image.mimeType};base64,${image.data}`;

/** The images waiting to be sent, each with a button that takes it out. */
export function PendingImages(props: {
  readonly images: readonly BotGroupImageUpload[];
  readonly onRemove: (index: number) => void;
}): ReactElement | null {
  if (props.images.length === 0) return null;
  return (
    <div className="qj-bot-group-pending" data-testid="bot-group-pending-images">
      {props.images.map((image, i) => (
        <span key={`${i}-${image.data.length}`} className="qj-bot-group-pending-item">
          <img src={dataUrl(image)} alt={image.name ?? `图片 ${i + 1}`} />
          <button type="button" aria-label={`移除${image.name ?? `图片 ${i + 1}`}`} onClick={() => props.onRemove(i)}>
            <X size={12} />
          </button>
        </span>
      ))}
    </div>
  );
}

/** Images read lately, kept since they do not change; the oldest go past this many. */
const KEPT_IMAGES = 24;
const loaded = new Map<string, string>();

function keep(id: string, url: string): void {
  loaded.delete(id);
  loaded.set(id, url);
  for (const old of loaded.keys()) {
    if (loaded.size <= KEPT_IMAGES) break;
    loaded.delete(old);
  }
}

function GroupImage(props: { readonly ctx?: Context; readonly groupId: string; readonly image: BotGroupImage; readonly onOpen: (url: string) => void }): ReactElement {
  const { ctx, groupId, image, onOpen } = props;
  const rpc = useBotRpcService(ctx);
  const [url, setUrl] = useState<string | null>(() => loaded.get(image.id) ?? null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (loaded.has(image.id) || !rpc) return undefined;
    let current = true;
    void rpc.call("bot.group.image", { id: groupId, imageId: image.id }).then(
      (res) => {
        const made = dataUrl(res);
        keep(image.id, made);
        if (current) setUrl(made);
      },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, [rpc, groupId, image.id, attempt]);

  if (failed) {
    // Gone, or not reachable just now (a reconnect): another try costs nothing
    return (
      <button
        type="button"
        className="qj-bot-group-image missing"
        onClick={() => { setFailed(false); setAttempt((n) => n + 1); }}
      >
        图片没有载入，点此重试
      </button>
    );
  }
  if (url === null) return <span className="qj-bot-group-image loading" aria-label="正在载入图片" />;
  return (
    <button type="button" className="qj-bot-group-image" onClick={() => onOpen(url)} aria-label={`查看${image.name ?? "图片"}`}>
      <img src={url} alt={image.name ?? "图片"} />
    </button>
  );
}

/** A message's images; one opens over the chat when clicked. */
export function MessageImages(props: { readonly ctx?: Context; readonly groupId: string; readonly images: readonly BotGroupImage[] }): ReactElement {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="qj-bot-group-images">
      {props.images.map((image) => (
        <GroupImage key={image.id} ctx={props.ctx} groupId={props.groupId} image={image} onOpen={setOpen} />
      ))}
      {open !== null && (
        <div
          className="qj-bot-group-lightbox"
          role="dialog"
          aria-label="图片"
          tabIndex={-1}
          ref={(el) => el?.focus()}
          onClick={() => setOpen(null)}
          onKeyDown={(e) => { if (e.key === "Escape") setOpen(null); }}
        >
          <img src={open} alt="" />
        </div>
      )}
    </div>
  );
}
