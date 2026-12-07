import { Entry } from "../../../components/entry";

export default async function JoinPage({ params }: { params: Promise<{ code: string }> }) {
  return <Entry code={(await params).code} />;
}
