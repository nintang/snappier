import { redirect } from "next/navigation";

type Props = {
  searchParams: Promise<{ processId?: string }>;
};

export default async function ProcessCompletedPage({ searchParams }: Props) {
  const { processId } = await searchParams;
  const target = processId
    ? `/recording-complete?processId=${encodeURIComponent(processId)}`
    : "/dashboard";
  redirect(target);
}
