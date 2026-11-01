/** Tamil Nadu & Puducherry serviceable pincode helpers (free, zero external latency). */

const TN_PREFIXES = ['60', '61', '62', '63', '64', '65', '66'];

/** Complete Puducherry (Pondicherry UT) pincode directory */
export const PUDUCHERRY_PINCODES: Record<string, { district: string; area: string }> = {
  // ── Mainland Puducherry (Pondicherry) ──
  '605001': { district: 'Pondicherry (Puducherry)', area: 'Pondicherry H.O / White Town / Beach Road' },
  '605002': { district: 'Pondicherry (Puducherry)', area: 'Muthialpet' },
  '605003': { district: 'Pondicherry (Puducherry)', area: 'Mudaliarpet' },
  '605004': { district: 'Pondicherry (Puducherry)', area: 'Nellithope' },
  '605005': { district: 'Pondicherry (Puducherry)', area: 'Ariankuppam / Oulgaret' },
  '605006': { district: 'Pondicherry (Puducherry)', area: 'Dhanvantari Nagar / JIPMER / Gorimedu' },
  '605007': { district: 'Pondicherry (Puducherry)', area: 'Reddiarpalayam' },
  '605008': { district: 'Pondicherry (Puducherry)', area: 'Lawspet' },
  '605009': { district: 'Pondicherry (Puducherry)', area: 'Thattanchavady / Kathirkamam' },
  '605010': { district: 'Pondicherry (Puducherry)', area: 'Villianur' },
  '605011': { district: 'Pondicherry (Puducherry)', area: 'Korkadu / Embalam' },
  '605012': { district: 'Pondicherry (Puducherry)', area: 'Bahour' },
  '605013': { district: 'Pondicherry (Puducherry)', area: 'Karikalampakkam' },
  '605014': { district: 'Pondicherry (Puducherry)', area: 'Ariyur' },
  '605102': { district: 'Pondicherry (Puducherry)', area: 'Kalapet / Pondicherry University' },
  '605105': { district: 'Pondicherry (Puducherry)', area: 'Thirubuvanai' },
  '605106': { district: 'Pondicherry (Puducherry)', area: 'Nettapakkam' },
  '605107': { district: 'Pondicherry (Puducherry)', area: 'Sorapet' },
  '605110': { district: 'Pondicherry (Puducherry)', area: 'Koodapakkam' },
  '605111': { district: 'Pondicherry (Puducherry)', area: 'Mannadipet' },
  '605501': { district: 'Pondicherry (Puducherry)', area: 'Sedarapet' },
  '605502': { district: 'Pondicherry (Puducherry)', area: 'Mettupalayam' },

  // ── Karaikal District ──
  '609601': { district: 'Karaikal', area: 'Karaikal H.O' },
  '609602': { district: 'Karaikal', area: 'Kovilpathu / Karaikal South' },
  '609603': { district: 'Karaikal', area: 'Kottucherry' },
  '609604': { district: 'Karaikal', area: 'Nedungadu' },
  '609605': { district: 'Karaikal', area: 'Neravy' },
  '609606': { district: 'Karaikal', area: 'T.R. Pattinam' },
  '609607': { district: 'Karaikal', area: 'Thirunallar' },
  '609608': { district: 'Karaikal', area: 'Varichikudy / Keezhakasakudy' },
  '609609': { district: 'Karaikal', area: 'Ambagarathur / Polagam' },

  // ── Mahe & Yanam Enclaves ──
  '673310': { district: 'Pondicherry (Puducherry)', area: 'Mahe' },
  '673311': { district: 'Pondicherry (Puducherry)', area: 'Naluthara (Mahe)' },
  '533464': { district: 'Pondicherry (Puducherry)', area: 'Yanam' },
};

export function normalizePincode(raw: string): string {
  return String(raw || '').replace(/\D/g, '').slice(0, 6);
}

export function isValidPincode(raw: string): boolean {
  return /^\d{6}$/.test(normalizePincode(raw));
}

/** Check if a pincode belongs to Puducherry / Pondicherry UT */
export function isPuducherryPincode(raw: string): boolean {
  const pin = normalizePincode(raw);
  if (PUDUCHERRY_PINCODES[pin]) return true;
  if (pin.startsWith('6050') || pin.startsWith('6096')) return true;
  return false;
}

/** Get Puducherry district and post office area details if applicable */
export function getPuducherryDetails(raw: string): { district: string; area: string } | null {
  const pin = normalizePincode(raw);
  if (PUDUCHERRY_PINCODES[pin]) return PUDUCHERRY_PINCODES[pin];
  if (pin.startsWith('6096')) return { district: 'Karaikal', area: 'Karaikal' };
  if (pin.startsWith('6050')) return { district: 'Pondicherry (Puducherry)', area: 'Puducherry' };
  return null;
}

/** Serviceable for ST Courier Express focus (TN, Puducherry + nearby common prefixes). */
export function isServiceablePincode(raw: string): boolean {
  const pin = normalizePincode(raw);
  if (!isValidPincode(pin)) return false;
  return (
    isPuducherryPincode(pin) ||
    TN_PREFIXES.some((p) => pin.startsWith(p)) ||
    pin.startsWith('5') ||
    pin.startsWith('67')
  );
}

export function pincodeDeliveryMessage(raw: string): {
  ok: boolean;
  message: string;
  region: 'tn' | 'puducherry' | 'india' | 'invalid';
  district?: string;
  area?: string;
} {
  const pin = normalizePincode(raw);
  if (!isValidPincode(pin)) {
    return { ok: false, message: 'Enter a valid 6-digit pincode.', region: 'invalid' };
  }
  const pudu = getPuducherryDetails(pin);
  if (pudu) {
    return {
      ok: true,
      message: `Deliverable via ST Courier — usually 1–2 days in ${pudu.district} (${pudu.area}).`,
      region: 'puducherry',
      district: pudu.district,
      area: pudu.area,
    };
  }
  if (TN_PREFIXES.some((p) => pin.startsWith(p))) {
    return {
      ok: true,
      message: 'Deliverable via ST Courier — usually 2–3 days in Tamil Nadu.',
      region: 'tn',
    };
  }
  if (isServiceablePincode(pin)) {
    return {
      ok: true,
      message: 'Deliverable via ST Courier — usually 3–5 days.',
      region: 'india',
    };
  }
  return {
    ok: false,
    message: 'This pincode may not be serviceable yet. Call +91 94860 17820 to confirm.',
    region: 'invalid',
  };
}
