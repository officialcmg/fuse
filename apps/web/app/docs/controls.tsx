"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Check,
  Copy,
  Search,
  Menu,
  X,
  ArrowUpRight,
  BookOpen,
  Terminal,
  Wallet,
  Route,
  ShieldCheck,
  Send,
  LifeBuoy,
  Braces,
  TriangleAlert,
  ChevronRight,
  WrapText,
} from "lucide-react";
import { Logo } from "../ui";
import s from "./docs.module.css";

export function CopyButton({
  value,
  label = "code",
}: {
  value: string;
  label?: string;
}) {
  const [state, set] = useState("Copy");
  useEffect(() => {
    if (state === "Copy") return;
    const t = setTimeout(() => set("Copy"), 2300);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <button
      className={s.copy}
      aria-label={state + " " + label}
      title={state}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          set("Copied");
        } catch {
          set("Select manually");
        }
      }}
    >
      {state === "Copied" ? <Check size={15} /> : <Copy size={15} />}
      <span aria-live="polite">{state}</span>
    </button>
  );
}
export function Examples({
  items,
}: {
  items: { label: string; code: string; html: ReactNode }[];
}) {
  const [selected, set] = useState(0);
  const item = items[selected];
  const [wrap, setWrap] = useState(false);
  return (
    <div className={s.example}>
      <div className={s.bar}>
        {items.map(({ label }, i) =>
          items.length === 1 ? (
            <span key={label}>{label}</span>
          ) : (
            <button
              key={label}
              aria-pressed={i === selected}
              onClick={() => set(i)}
            >
              {label}
            </button>
          ),
        )}
        <button
          className={s.wrap}
          aria-pressed={wrap}
          title="Wrap lines"
          aria-label="Wrap lines"
          onClick={() => setWrap(!wrap)}
        >
          <WrapText size={16} />
        </button>
        <CopyButton key={selected} value={item.code} />
      </div>
      <pre
        data-wrap={wrap}
        key={selected}
        tabIndex={0}
        aria-label={item.label + " example"}
      >
        {item.html}
      </pre>
    </div>
  );
}
export type Entry = {
  name: string;
  url: string;
  group: string;
  words: string;
  sections: { title: string; id: string }[];
};
const icons = [
  BookOpen,
  Terminal,
  Wallet,
  Route,
  ShieldCheck,
  Send,
  LifeBuoy,
  Braces,
  TriangleAlert,
];
export function Frame({
  pages,
  current,
  children,
}: {
  pages: Entry[];
  current: number;
  children: ReactNode;
}) {
  const search = useRef<HTMLDialogElement>(null),
    menu = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const { sections, name } = pages[current];
  const [active, setActive] = useState(sections[0].id);
  function openSearch() {
    menu.current?.close();
    setQuery("");
    search.current?.showModal();
  }
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        openSearch();
      }
    }
    function scroll() {
      const last =
        window.innerHeight + window.scrollY >=
        document.documentElement.scrollHeight - 3;
      const target = sections
        .filter(
          ({ id }) =>
            last ||
            (document.getElementById(id)?.getBoundingClientRect().top ??
              Infinity) < 160,
        )
        .at(-1);
      setActive(target?.id ?? sections[0].id);
    }
    scroll();
    window.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("scroll", scroll);
      window.removeEventListener("keydown", key);
    };
  }, [sections]);
  const links = pages.map(({ name, url, group }, i) => {
    const Icon = icons[i];
    return (
      <div key={url}>
        {pages[i - 1]?.group !== group && <strong>{group}</strong>}
        <a href={url} aria-current={i === current ? "page" : undefined}>
          <Icon size={17} />
          {name}
        </a>
      </div>
    );
  });
  const results = pages
    .flatMap((p) => [
      { title: p.name, url: p.url, detail: p.group, words: p.words },
      ...p.sections.map((h) => ({
        title: h.title,
        url: p.url + "#" + h.id,
        detail: p.name,
        words: "",
      })),
    ])
    .filter((r) =>
      query
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .every((word) =>
          [r.title, r.detail, r.words].join(" ").toLowerCase().includes(word),
        ),
    );
  return (
    <div className={s.root}>
      <a href="#content" className={s.skip}>
        Skip to content
      </a>
      <div className={s.top}>
        <div>
          <button
            aria-label="Open navigation"
            className={s.mobile}
            onClick={() => menu.current?.showModal()}
          >
            <Menu size={21} />
          </button>
          <Logo />
          <a className={s.brand} href="/docs">
            Docs
          </a>
          <button
            className={s.search}
            onClick={openSearch}
            aria-label="Search documentation"
          >
            <Search size={17} />
            <span>Search docs</span>
            <kbd>⌘ K</kbd>
          </button>
          <a
            className={s.spec}
            href="https://api.fuse.chrismg.dev/openapi.json"
          >
            OpenAPI <ArrowUpRight size={15} />
          </a>
          <a className={s.launch} href="/app">
            Open app <ArrowUpRight size={16} />
          </a>
        </div>
      </div>
      <div className={s.grid}>
        <div className={s.side} role="navigation" aria-label="Documentation">
          {links}
        </div>
        <main id="content" className={s.body}>
          <div className={s.crumb}>
            {pages[current].group}
            <ChevronRight size={14} />
            {name}
          </div>
          {children}
          <div className={s.pager}>
            {[current - 1, current + 1].map(
              (i) =>
                pages[i] && (
                  <a key={i} href={pages[i].url} data-next={i > current}>
                    <small>{i < current ? "← Previous" : "Next →"}</small>
                    {pages[i].name}
                  </a>
                ),
            )}
          </div>
        </main>
        <div className={s.toc} role="navigation" aria-label="On this page">
          <strong>On this page</strong>
          {sections.map(({ id, title }) => (
            <a
              key={id}
              href={"#" + id}
              aria-current={id === active ? "location" : undefined}
            >
              {title}
            </a>
          ))}
          <a href="#content">Back to top ↑</a>
        </div>
      </div>
      <dialog className={s.drawer} ref={menu} aria-label="Documentation menu">
        <div className={s.dialogTop}>
          Documentation
          <button
            aria-label="Close navigation"
            onClick={() => menu.current?.close()}
          >
            <X size={20} />
          </button>
        </div>
        {links}
        <a href="https://api.fuse.chrismg.dev/openapi.json">OpenAPI ↗</a>
      </dialog>
      <dialog className={s.find} ref={search} aria-label="Search documentation">
        <div className={s.dialogTop}>
          <Search size={19} />
          <input
            autoFocus
            aria-label="Search terms"
            placeholder="Search topics or endpoints…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && results.length) {
                search.current?.close();
                location.assign(results[0].url);
              }
            }}
          />
          <button
            aria-label="Close search"
            onClick={() => search.current?.close()}
          >
            <X size={19} />
          </button>
        </div>
        <div>
          {results.map((r) => (
            <a key={r.url} href={r.url} onClick={() => search.current?.close()}>
              {r.title}
              <small>{r.detail}</small>
            </a>
          ))}
          {!results.length && (
            <p>No matches. Try “quote”, “memo” or “status”.</p>
          )}
        </div>
      </dialog>
    </div>
  );
}
