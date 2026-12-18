import type { ReactElement } from "react";
import { prerender } from "react-dom/static";

/** Render through Suspense so integration checks see the selected page, not its loading UI. */
export async function renderResolvedMarkup(element: ReactElement): Promise<string> {
  const { prelude } = await prerender(element);
  // Ignore React's invisible hydration separators between adjacent text nodes.
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
}
