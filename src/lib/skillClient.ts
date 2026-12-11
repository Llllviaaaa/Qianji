import type {
  SkillCreateParams,
  SkillCreateResult,
  SkillDeleteParams,
  SkillInfo,
  SkillListResult,
  SkillReadParams,
  SkillReadResult,
  SkillSaveParams,
  SkillToggleParams,
} from "@qianji/protocol";
import { harnessRuntimes } from "./harnessRuntime";

function withCwd<T extends { cwd?: string }>(params: T): T {
  const next: T = { ...params };
  const raw = typeof params.cwd === "string" ? params.cwd.trim() : "";
  if (raw !== "") next.cwd = raw;
  else delete next.cwd;
  return next;
}

export const skillClient = {
  async list(cwd?: string): Promise<SkillInfo[]> {
    const { skills } = await harnessRuntimes.call(
      "skill.list",
      withCwd({ cwd }),
    );
    return skills;
  },

  read(params: SkillReadParams): Promise<SkillReadResult> {
    return harnessRuntimes.call("skill.read", withCwd(params));
  },

  create(params: SkillCreateParams): Promise<SkillCreateResult> {
    return harnessRuntimes.call("skill.create", withCwd(params));
  },

  save(params: SkillSaveParams): Promise<SkillListResult> {
    return harnessRuntimes.call("skill.save", withCwd(params));
  },

  toggle(params: SkillToggleParams): Promise<SkillListResult> {
    return harnessRuntimes.call("skill.toggle", withCwd(params));
  },

  delete(params: SkillDeleteParams): Promise<SkillListResult> {
    return harnessRuntimes.call("skill.delete", withCwd(params));
  },
};
