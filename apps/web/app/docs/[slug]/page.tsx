import { Guide, pages } from "../guide";
import { notFound } from "next/navigation";
export const dynamicParams = false;
export function generateStaticParams() {
  return pages.slice(1).map((p) => ({ slug: p.url.split("/").pop()! }));
}
type Props = { params: Promise<{ slug: string }> };
async function index({ params }: Props) {
  const { slug } = await params;
  const i = pages.findIndex((p) => p.url === "/docs/" + slug);
  if (i < 0) notFound();
  return i;
}
export async function generateMetadata(props: Props) {
  const p = pages[await index(props)];
  return {
    title: p.name + " · Fuse Docs",
    description: p.sections.map((h) => h.title).join(" · "),
  };
}
export default async function Topic(props: Props) {
  return <Guide index={await index(props)} />;
}
