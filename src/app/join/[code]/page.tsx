import { Entry } from "../../../components/trip/entry";

export default async function JoinPage({ params }: { params: Promise<{ code: string }> }) {
  return <Entry code={(await params).code} />;
}
