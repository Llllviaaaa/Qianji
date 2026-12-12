import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { agent } from "../lib/agent";
import { changesEditedBy, sessionEditedPaths } from "../lib/sessionEdits";
import type { GitSnapshot, UiMessage } from "../types";

export function useSessionEditedFiles(cwd: string, git: GitSnapshot | null, messages: readonly UiMessage[]) {
  const edited = useMemo(() => sessionEditedPaths(messages), [messages]);
  const { data: root } = useQuery({
    queryKey: ["session-git-root", cwd],
    queryFn: () => agent.gitRepositoryRoot(cwd),
    enabled: Boolean(cwd && git?.isRepository && git.files.length && edited.length),
    staleTime: 60_000,
    retry: false,
  });
  return useMemo(
    () => root && git?.isRepository ? changesEditedBy(git.files, edited, root, cwd) : [],
    [cwd, edited, git, root],
  );
}
