export interface LatLng {
  lat: number;
  lng: number;
}

export type PlaceCategory = 
  | 'heritage'
  | 'beach'
  | 'market'
  | 'food'
  | 'nature'
  | 'spiritual'
  | 'modern';

export interface PlaceSuggestion {
  placeId: string;
  primaryText: string;
  secondaryText: string;
  fullText: string;
  types?: string[];
  city?: string;
  state?: string;
  stateCode?: string;
  isPrioritized?: boolean;
}

export interface Destination {
  id: string;
  placeId?: string;
  name: string;
  originalName?: string;
  isCurrentLocation?: boolean;
  isCustomName?: boolean;
  customName?: string;
  hindiName?: string;
  category: PlaceCategory;
  description: string;
  address: string;
  shortAddress?: string;
  city?: string;
  state?: string;
  stateCode?: string;
  country?: string;
  coordinates: LatLng;
  rating: number;
  reviewsCount: number;
  typicalVisitDurationMinutes: number;
  photoUrl: string;
  tags: string[];
  bestTimeToVisit?: string;
}

export interface SelectedStop extends Destination {
  stopOrder: number;
  sourceTripId?: string;
  customNotes?: string;
  customDurationMinutes?: number;
  distanceToNextKm?: number;
  timeToNextMinutes?: number;
}

export interface RouteMetrics {
  totalDistanceKm: number;
  totalDurationMinutes: number;
  totalStops: number;
  estimatedFuelCostInr: number;
  efficiencySavingsKm?: number;
  efficiencySavingsMinutes?: number;
}

export type TravelMode = 'DRIVING' | 'TRANSIT' | 'WALKING';

export interface TripState {
  id: string;
  title: string;
  date: string;
  travelMode: TravelMode;
  stops: SelectedStop[];
  isOptimized: boolean;
  isSaving: boolean;
  lastSavedAt: string | null;
}

export interface TripCollection {
  id: string;
  userId?: string;
  name: string;
  description?: string;
  travelMode: TravelMode;
  stops: SelectedStop[];
  isOptimized?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GlobalStartPoint {
  tripId: string;
  stopId: string;
}

export interface AllTripsPreferences {
  activeTripId?: string | 'ALL';
  globalStart: GlobalStartPoint | null;
  allTripsOrder?: GlobalStartPoint[];
  allTripsOptimized?: boolean;
  updatedAt?: string;
}

export interface TripGroupedDestinations<T = SelectedStop> {
  tripId: string;
  tripName: string;
  description?: string;
  destinations: T[];
}

export interface StateGroupedDestinations<T = SelectedStop> {
  state: string;
  stateCode?: string;
  destinations: T[];
}

export interface SharedTripData {
  shareId?: string;
  title: string;
  ownerName?: string;
  selectedState?: string;
  tripId?: string;
  tripName?: string;
  isAllTrips?: boolean;
  trips?: {
    id: string;
    name: string;
    description?: string;
    stops: SelectedStop[];
    travelMode: TravelMode;
    totalDestinations: number;
  }[];
  stops: SelectedStop[];
  travelMode: TravelMode;
  totalDestinations: number;
  isActive?: boolean;
  isRevoked?: boolean;
  revokedAt?: string;
  createdAt?: string;
}
