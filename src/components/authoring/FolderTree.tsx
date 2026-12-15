import Link from "next/link";
import type { ReactNode } from "react";
import {
  buildFolderTree,
  NOT_IN_A_FOLDER,
  type FolderNode,
  type FolderRow,
  type FolderView,
} from "@/lib/authoring/folders";
import type { ItemSearch } from "@/lib/authoring/bankSearch";
import { bankViewHref, NO_FILTER, type TagFilter } from "@/lib/authoring/tagFilter";
import { NO_EMPTY_PREFETCH } from "@/components/ui/linkPrefetch";

export interface FolderTreeProps {
  bankId: string;
  folders: readonly FolderRow[];
  view: FolderView;
  /** The bank page's tag filter and any search, kept by every link. */
  filter?: TagFilter & Partial<ItemSearch>;
}

const linkClass =
  "tap-target flex min-w-0 items-center rounded-sm px-2 text-sm break-words text-ink-1 transition-colors duration-fast hover:bg-surface-2 aria-[current=page]:font-medium aria-[current=page]:text-accent-ink";

function TreeLink({
  href,
  current,
  children,
}: {
  href: string;
  current: boolean;
  children: ReactNode;
}) {
  return (
    <Link
      prefetch={NO_EMPTY_PREFETCH}
      href={href}
      aria-current={current ? "page" : undefined}
      className={linkClass}
    >
      {children}
    </Link>
  );
}

function Branch({
  nodes,
  hrefFor,
  currentId,
  nested,
}: {
  nodes: FolderNode[];
  hrefFor: (view: FolderView) => string;
  currentId: string | null;
  nested: boolean;
}) {
  return (
    <ul className={nested ? "ml-3 flex flex-col border-l border-line pl-2" : "flex flex-col"}>
      {nodes.map((node) => (
        <li key={node.id}>
          <TreeLink href={hrefFor({ kind: "folder", id: node.id })} current={node.id === currentId}>
            {node.name}
          </TreeLink>
          {node.children.length > 0 ? (
            <Branch nodes={node.children} hrefFor={hrefFor} currentId={currentId} nested />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * A bank's folders as nested lists of links: every link is reachable with Tab and opens with
 * Enter, and the open view is marked as the current page.
 */
export function FolderTree({ bankId, folders, view, filter = NO_FILTER }: FolderTreeProps) {
  // Opening another folder keeps the tag filter and search, so they combine.
  const hrefFor = (target: FolderView) => bankViewHref(bankId, target, filter);
  const tree = buildFolderTree(folders);
  return (
    <nav aria-label="Folders" className="flex flex-col gap-2">
      <ul className="flex flex-col">
        <li>
          <TreeLink href={hrefFor({ kind: "all" })} current={view.kind === "all"}>
            {/* "All questions" while a quiz has folders of its own; #417 retires them. */}
            All questions
          </TreeLink>
        </li>
        <li>
          <TreeLink href={hrefFor({ kind: "unfiled" })} current={view.kind === "unfiled"}>
            {NOT_IN_A_FOLDER}
          </TreeLink>
        </li>
      </ul>
      <div className="border-t border-line pt-2">
        {tree.length > 0 ? (
          <Branch
            nodes={tree}
            hrefFor={hrefFor}
            currentId={view.kind === "folder" ? view.id : null}
            nested={false}
          />
        ) : (
          <p className="px-2 text-sm text-ink-2">No folders yet.</p>
        )}
      </div>
    </nav>
  );
}
