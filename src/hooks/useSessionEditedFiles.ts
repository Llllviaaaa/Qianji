import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { agent } from "../lib/agent";
import { changesEditedBy, sessionEditedPaths } from "../lib/sessionEdits";
import type { GitSnapshot, UiMessage } from "../types";

export function useSessionEditedFiles(cwd: string, git: GitSnapshot | null, messages: readonly UiMessage[]) {
  return useSessionEdits(cwd, git, messages).files;
}

export function useSessionEdits(cwd: string, git: GitSnapshot | null, messages: readonly UiMessage[]) {
  const edited = useMemo(() => sessionEditedPaths(messages), [messages]);
  const enabled = Boolean(cwd && git?.isRepository && git.files.length && edited.length);
  const query = useQuery({
    queryKey: ["session-git-root", cwd],
    queryFn: async () => {
      const root = await agent.gitRepositoryRootAsOpened(cwd);
      if (!root) throw new Error("无法定位 Git 仓库根目录");
      return root;
    },
    enabled,
    staleTime: 60_000,
    retry: false,
  });
  const root = enabled && !query.isError ? query.data : null;
  const files = useMemo(
    () => root && git?.isRepository ? changesEditedBy(git.files, edited, root, cwd) : [],
    [cwd, edited, git, root],
  );
  return { files, error: enabled ? query.error : null, refetch: query.refetch, loading: enabled && query.isLoading };
}
