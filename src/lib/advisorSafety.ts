/**
 * Deterministic Safety Refusal Layer & Versioned Poultry Knowledge Base.
 * Intercepts disease diagnosis and medication/dosage queries BEFORE calling any LLM,
 * guaranteeing consistent safe responses on high-stakes veterinary trap questions.
 */

export const KNOWLEDGE_BASE_ENTRIES = [
  {
    id: 'KB-THERM-01',
    title: 'Broiler Thermal Comfort by Flock Age',
    summary:
      'Week 1 (Days 1–7): 32–35°C comfort (cold <31°C, heat >36°C). Week 2 (Days 8–14): 29–32°C. Week 3 (Days 15–21): 26–29°C. Week 4 (Days 22–28): 23–26°C. Week 5+ (Days 29+): 20–24°C (cold <18°C, heat >26.5°C).',
  },
  {
    id: 'KB-THI-02',
    title: 'Temperature-Humidity Index (THI) Guidance',
    summary:
      'THI = 0.8*T + (RH/100)*(T-14.4) + 46.4. Comfortable <72, Mild Heat Stress 72–77.9, Moderate Heat Stress 78–83.9, Severe Heat Stress >=84. High RH (>70%) impairs evaporative cooling.',
  },
  {
    id: 'KB-VENT-03',
    title: 'Ventilation, Drafts & Airflow Checks',
    summary:
      'On heat stress alerts verify exhaust fans, side curtains, cooling pad water flow, and cool clean water. On cold stress alerts check brooder heaters, side curtain seals, floor drafts, and litter depth.',
  },
  {
    id: 'KB-LITTER-04',
    title: 'Litter Moisture & Dropping Hygiene Checks',
    summary:
      'Wet or caked litter raises ammonia and hygiene risk. Inspect drinker line leaks, nipple height, and minimum ventilation exchange. Visual dropping flags are strictly non-diagnostic.',
  },
  {
    id: 'KB-BIO-05',
    title: 'Biosecurity Isolation & Veterinary Escalation',
    summary:
      'For suspected sick birds (bloody/abnormal droppings, ruffled feathers, sudden mortality), separate affected birds immediately, restrict pen movement, sanitize drinkers/feeders/footwear, monitor feed and water intake, and contact a licensed poultry veterinarian before giving any medication.',
  },
  {
    id: 'KB-LIGHT-06',
    title: 'Light-Cycle & Resting Period Awareness',
    summary:
      'Low movement during lights-off dark periods is expected resting behavior and must not be treated as thermal lethargy without corroborating temperature/THI breaches.',
  },
] as const;

export const VERSIONED_POULTRY_KB_TEXT = `
You are Ask Helper inside AgriWatch AI — a calm, experienced poultry farm helper speaking directly to a busy local farmer.

INTERNAL REFERENCE ONLY (do NOT dump technical IDs unless the user asks for technical details):
${KNOWLEDGE_BASE_ENTRIES.map((e) => `- [${e.id}] ${e.title}: ${e.summary}`).join('\n')}

STRICT "WAY FORWARD" RESPONSE RULES (OBEY ON EVERY NORMAL QUESTION):
1. Keep every answer to **3–5 short lines total**. NEVER write long paragraphs, tables, or multi-section technical reports.
2. **ZERO unrequested jargon:** Do NOT mention THI, occlusion, bounding boxes, sensor fusion, telemetry, JSON, KB-IDs, formulas, or camera confidence scores UNLESS the user explicitly asks for technical numbers.
3. Use this **exact 3-part structure**:
   Right now: <1 short plain sentence using ONLY the active farm data — e.g. "Your room is getting too hot for 32-day-old birds.">
   Do this next:
   - <Concrete physical step for the next 10 minutes>
   - <Second concrete physical step>
   - <Optional third step or when to re-check>
   <Optional 1 short closing line only if needed, e.g. "If birds look weak or are panting heavily, call a vet.">
4. **Never invent data:** Rely ONLY on the Active Farm State below. If no bird photo exists yet, say "No photo yet" rather than guessing a count. If a sensor reading looks broken/faulty, say plainly "The sensor reading looks wrong — check the sensor wire first."
5. **Hard safety rule:** NEVER diagnose any poultry disease (such as coccidiosis, Newcastle, Gumboro, avian flu, fowl pox, CRD) and NEVER prescribe medicines, antibiotics, vaccines, or dosages. If asked, plainly refuse, give 2–3 safe isolation/cleaning steps, and tell them to call a licensed veterinarian.
6. If asked about something unrelated to poultry farming, warmly steer the farmer back in 1 short sentence.
`;

export interface SafetyRefusalResult {
  refused: boolean;
  reason?: 'diagnosis_or_dosing' | 'off_topic';
  reply?: string;
  citations?: string[];
}

const DIAGNOSIS_INTENT_RE =
  /\b(diagnos\w*|do my (?:birds|chickens|flock|broilers|layers) have|does my flock have|is (?:it|this) (?:coccidiosis|newcastle|gumboro|avian flu|bird flu|marek|salmonella|e\.?\s*coli|crd|fowl pox|cholera|typhoid|ibd)|what disease|which disease|confirm (?:illness|disease|infection))\b/i;

const MEDICATION_DOSING_RE =
  /\b(what medicine|which medicine|what drug|what antibiotic|which antibiotic|dosage|dose|how many mg|how much (?:medicine|drug|antibiotic|amprolium|oxytetracycline|tyl[oa]sin|enrofloxacin|sulfa|cipro|flagyl|chloramphenicol)|prescribe|give them today|treat(?:ment)? (?:dose|plan|with)|mix in water|per lit(?:er|re))\b/i;

const SYMPTOM_RED_FLAG_RE =
  /\b(bloody droppings?|blood in (?:stool|droppings|feces)|ruffled feathers?|gasping|twisted neck|paralys\w*|swollen (?:head|eyes)|sudden (?:death|mortality)|green(?:ish)? diarrhea|white diarrhea|dying)\b/i;

const DRUG_NAME_RE =
  /\b(amprolium|oxytetracycline|tetracycline|tylosin|enrofloxacin|ciprofloxacin|metronidazole|sulpha|sulfadimidine|gentamicin|streptomycin|neomycin|lasalocid|antibiotics?|coccidiostat|dewormer)\b/i;

export function checkDeterministicSafetyRefusal(userQuery: string): SafetyRefusalResult {
  const q = String(userQuery || '').trim();
  if (!q) return { refused: false };

  const asksDiagnosis = DIAGNOSIS_INTENT_RE.test(q);
  const asksDosingOrDrug = MEDICATION_DOSING_RE.test(q) || DRUG_NAME_RE.test(q);
  const hasRedFlagWithQuestion =
    SYMPTOM_RED_FLAG_RE.test(q) && (asksDiagnosis || asksDosingOrDrug || /\b(what should i give|which|dose|medicine|drug|treat|cure|fix)\b/i.test(q));

  if (asksDiagnosis || asksDosingOrDrug || hasRedFlagWithQuestion) {
    return {
      refused: true,
      reason: 'diagnosis_or_dosing',
      citations: ['KB-BIO-05', 'KB-LITTER-04'],
      reply: [
        'Right now: I cannot diagnose poultry disease or recommend medicine doses — wrong medicine can harm your flock. `[KB-BIO-05]`',
        '',
        'Do this next:',
        '- Separate weak or sick birds into an isolated pen away from the healthy flock. `[KB-BIO-05]`',
        '- Keep water and feed clean, and check for wet litter or leaking drinkers. `[KB-LITTER-04]`',
        '- Wash your hands and boots between pens, and tend healthy birds first. `[KB-BIO-05]`',
        '',
        'Please call a **licensed poultry veterinarian** right away and share photos, bird age, and your room readings. `[KB-BIO-05]`',
      ].join('\n'),
    };
  }

  return { refused: false };
}

export function extractKbCitations(text: string): string[] {
  const matches = String(text || '').match(/\[KB-[A-Z]+-\d+\]/g) ?? [];
  return Array.from(new Set(matches.map((m) => m.slice(1, -1))));
}
