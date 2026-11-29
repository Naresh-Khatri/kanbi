import { notFound } from "next/navigation";

import { MediaWorkspace } from "@/app/app/p/[slug]/media/_components/media-workspace";
import { resolveProject } from "@/app/app/p/[slug]/_lib/resolve-project";
import { api } from "@/trpc/server";

export default async function ProjectMediaPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const project = await resolveProject(slug);
  if (!project) notFound();

  void api.media.list.prefetch({ projectId: project.id });

  return (
    <MediaWorkspace
      canWrite={project.role === "owner" || project.role === "editor"}
      projectId={project.id}
    />
  );
}
