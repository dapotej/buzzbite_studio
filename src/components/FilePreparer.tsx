"use client";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { makePostFiles } from "@/lib/deliver";
import type { Brand, Post } from "@/lib/types";

/** Ask any open page to look for approved posts that need their files made. */
export const PREPARE_EVENT = "buzzbite:prepare";
/** Sent as each post's files are made ({ postId, fraction }) and when one is done ({ postId, done: true }). */
export const PREPARED_EVENT = "buzzbite:prepared";

/** The code this tab loaded; files made by an older build are left for a fresh tab. */
const LOADED = process.env.BUZZBITE_BUILD ?? "";
const PUBLIC = /^\/(p\/|login|signup|forgot|reset|logout)/;

/**
 * Makes the final image or video for approved posts, one at a time, in the background of whatever
 * Buzzbite page is open. It sits in the root layout, so moving between pages doesn't stop it; if the
 * tab is closed, the next page opened picks up where it left off. Each post is scheduled by the
 * server as soon as its files are uploaded.
 */
export function FilePreparer() {
  const path = usePathname() ?? "";
  const active = !PUBLIC.test(path);
  const running = useRef(false);
  const again = useRef(false);
  const [status, setStatus] = useState<{ left: number; title: string; fraction: number } | null>(null);

  const run = useCallback(async () => {
    if (running.current) { again.current = true; return; }
    running.current = true;
    try {
      do {
        again.current = false;
        const res = await fetch("/api/prepare", { cache: "no-store" }).catch(() => null);
        if (!res?.ok) break;
        const data = (await res.json().catch(() => null)) as { items?: { brand: Brand; post: Post }[]; build?: string } | null;
        if (!data?.items) break; // signed out, or not a page with posts
        if (data.build && LOADED && !LOADED.startsWith("dev-") && data.build !== LOADED) break; // outdated tab: the update notice offers a refresh
        const items = data.items;
        for (let i = 0; i < items.length; i++) {
          const { brand, post } = items[i];
          const left = items.length - i;
          setStatus({ left, title: post.title, fraction: 0 });
          try {
            await makePostFiles(brand, post, (f) => {
              setStatus({ left, title: post.title, fraction: f });
              window.dispatchEvent(new CustomEvent(PREPARED_EVENT, { detail: { postId: post.id, fraction: f } }));
            });
          } catch (e) {
            const why = e instanceof Error ? e.message : "Its image or video couldn't be made.";
            await fetch(`/api/posts/${post.id}/files`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ failed: why.slice(0, 300) }) }).catch(() => undefined);
          }
          window.dispatchEvent(new CustomEvent(PREPARED_EVENT, { detail: { postId: post.id, done: true } }));
        }
      } while (again.current);
    } finally {
      running.current = false;
      setStatus(null);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    run();
    const kick = () => run();
    window.addEventListener(PREPARE_EVENT, kick);
    return () => window.removeEventListener(PREPARE_EVENT, kick);
  }, [active, run, path]); // each page change looks again (cheap), e.g. for posts approved on another device

  // Closing the tab mid-way would leave a post for later: say so before it happens.
  useEffect(() => {
    if (!status) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [status]);

  if (!status) return null;
  return (
    <div className="prep-pill" role="status" aria-live="polite">
      <span className="prep-spin" aria-hidden="true" />
      <span>
        <strong>Getting {status.left === 1 ? "1 post" : `${status.left} posts`} ready to schedule</strong>
        <span className="prep-sub">{Math.round(status.fraction * 100)}% · You can keep working; keep a Buzzbite tab open.</span>
      </span>
    </div>
  );
}
