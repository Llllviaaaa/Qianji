import { createContext, type ReactNode } from "react";

/** Let the two default chrome slots share one row without coupling third-party renderers. */
export const IntegratedTopbar = createContext<ReactNode>(null);
