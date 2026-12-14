export type BayState = "Available" | "Occupied" | "Overstaying" | "Unmonitored";
export type VehicleClass = "Bus" | "UV Express";
export type ViolationType = "overstay" | "wrong_vehicle_type";

/** An alert active on a bay right now. Title and message come from the backend (one wording source). */
export interface BayAlert {
  type: ViolationType;
  title: string;
  message: string;
}

export interface Bay {
  monitored?: boolean;
  cameraId?: string | null;
  observationEpoch?: string | null;
  id: number;
  type: "Northbound" | "Southbound";
  status: BayState;
  vehicleType?: VehicleClass | null;
  sessionId?: string | null;
  route?: string | null;
  routeDetails?: string[];
  ocrState?: "Detecting" | "Recognized" | "Unknown" | null;
  ocrConfidence?: number | null;
  elapsedSeconds?: number;
  /** seconds remaining (positive = occupied, negative = overstaying) */
  timeRemaining?: number | null;
  /** maximum stay for the parked vehicle type (or the bay's allowed type when empty) */
  limitSeconds?: number;
  allowedVehicleType?: VehicleClass | null;
  /** confirmed over the backend's window; never from a single frame */
  wrongVehicleType?: boolean;
  alerts?: BayAlert[];
  audioPlayed?: boolean;
}

export interface Detection {
  id: number;
  time: string;
  vehicle: VehicleClass;
  slot: number;
  action: string;
}
