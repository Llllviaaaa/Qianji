/**
 * The images of group messages, as files beside groups.json (`group-files/<group>/<image>`),
 * so the room's JSON stays small. Each image is checked for type and size when it comes in.
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "@qianji/kernel";
import type { ModelInfo, ProviderInfo } from "@qianji/llm";
import {
  BOT_GROUP_IMAGE_BYTES, BOT_GROUP_IMAGE_LIMIT, BOT_GROUP_IMAGE_TYPES, isRecord,
  type BotGroupImage, type BotGroupImageUpload,
} from "@qianji/protocol";

const EXTENSIONS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
const SAFE_ID = /^img-[0-9a-f]{12}$/;
const SAFE_GROUP = /^group-[0-9a-f]{8}$/;

/** The uploads in a request, checked; throws in words for the user. */
export function checkUploads(raw: unknown): BotGroupImageUpload[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error("图片格式不对");
  if (raw.length > BOT_GROUP_IMAGE_LIMIT) throw new Error(`一条消息最多 ${BOT_GROUP_IMAGE_LIMIT} 张图片`);
  return raw.map((item) => {
    if (!isRecord(item) || typeof item.mimeType !== "string" || typeof item.data !== "string") throw new Error("图片格式不对");
    if (!(BOT_GROUP_IMAGE_TYPES as readonly string[]).includes(item.mimeType)) throw new Error("只支持 PNG、JPEG、GIF 和 WebP 图片");
    // Base64 holds 3 bytes in every 4 characters, less its padding
    const padding = item.data.endsWith("==") ? 2 : item.data.endsWith("=") ? 1 : 0;
    if ((item.data.length / 4) * 3 - padding > BOT_GROUP_IMAGE_BYTES) {
      throw new Error(`图片不能超过 ${Math.round(BOT_GROUP_IMAGE_BYTES / 1024 / 1024)} MB`);
    }
    return { mimeType: item.mimeType, data: item.data, ...(typeof item.name === "string" ? { name: item.name.slice(0, 120) } : {}) };
  });
}

export class GroupFiles {
  constructor(private readonly dir: string) {}

  private folder(groupId: string): string {
    if (!SAFE_GROUP.test(groupId)) throw new Error("群组标识不对");
    return join(this.dir, "group-files", groupId);
  }

  private file(groupId: string, image: Pick<BotGroupImage, "id" | "mimeType">): string {
    if (!SAFE_ID.test(image.id)) throw new Error("图片标识不对");
    return join(this.folder(groupId), `${image.id}.${EXTENSIONS[image.mimeType] ?? "bin"}`);
  }

  save(groupId: string, uploads: readonly BotGroupImageUpload[]): BotGroupImage[] {
    if (uploads.length === 0) return [];
    return uploads.map((upload) => {
      const image: BotGroupImage = {
        id: `img-${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        mimeType: upload.mimeType,
        ...(upload.name ? { name: upload.name } : {}),
      };
      writeFileAtomic(this.file(groupId, image), Buffer.from(upload.data, "base64"));
      return image;
    });
  }

  /** The image's bytes as base64, or undefined when it is gone. */
  read(groupId: string, image: Pick<BotGroupImage, "id" | "mimeType">): string | undefined {
    const file = this.file(groupId, image);
    return existsSync(file) ? readFileSync(file).toString("base64") : undefined;
  }

  drop(groupId: string, images: readonly BotGroupImage[]): void {
    for (const image of images) rmSync(this.file(groupId, image), { force: true });
  }

  dropGroup(groupId: string): void {
    rmSync(this.folder(groupId), { recursive: true, force: true });
  }
}

/** What the vision check needs from the LLM service. */
export interface ModelCatalog {
  listProviders(): ProviderInfo[];
  listModels(provider: string, signal?: AbortSignal): Promise<ModelInfo[]>;
}

const SEEN_FOR_MS = 10 * 60 * 1000;

/**
 * Whether a model can be sent images. Its listed `input` decides; with none listed, only the
 * Anthropic API is taken to read them (every Claude model does). Unknown means no: an image a
 * model refuses stays in that Bot's group chat and fails every turn after it.
 */
export function visionCheck(catalog: () => ModelCatalog | undefined): (model: { provider: string; model: string }) => Promise<boolean> {
  const known = new Map<string, { sees: boolean; at: number }>();
  return async (model) => {
    const key = `${model.provider}\u0000${model.model}`;
    const hit = known.get(key);
    if (hit && Date.now() - hit.at < SEEN_FOR_MS) return hit.sees;
    const llm = catalog();
    if (!llm) return false;
    const provider = llm.listProviders().find((p) => p.id === model.provider);
    const models = await llm.listModels(model.provider, AbortSignal.timeout(5_000)).catch(() => []);
    const input = models.find((m) => m.id === model.model)?.input;
    const sees = input ? input.includes("image") : provider?.api === "anthropic";
    known.set(key, { sees, at: Date.now() });
    return sees;
  };
}
