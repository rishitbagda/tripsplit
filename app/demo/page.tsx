import { TripShell } from "../../components/trip-shell";
import { readDemoSnapshot } from "../../scripts/demo-snapshot.mjs";

export default function DemoPage() {
  const { state, close_analysis } = readDemoSnapshot();
  return <TripShell readOnly today={state.trip.end_date ?? ""} state={{
    ...state, trip: { ...state.trip, join_code: "", close_analysis },
  }} />;
}
