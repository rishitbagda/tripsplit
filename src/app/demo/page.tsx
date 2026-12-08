import { TripShell } from "../../components/trip/trip-shell";
import { readDemoSnapshot } from "../../../scripts/demo-snapshot.mjs";

export default function DemoPage() {
  const { state, close_analysis } = readDemoSnapshot();
  const snapshotDay = Object.keys(close_analysis.by_day).sort().at(-1) ?? state.trip.end_date ?? "";
  return <TripShell readOnly today={snapshotDay} state={{
    ...state, trip: { ...state.trip, join_code: "", close_analysis },
  }} />;
}
