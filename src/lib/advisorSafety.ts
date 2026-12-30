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
You are the AgriWatch AI Poultry Monitoring Assistant (Knowledge Base v2.0).

VERSIONED POULTRY KNOWLEDGE BASE (cite matching IDs like [KB-THERM-01] in your answers):
${KNOWLEDGE_BASE_ENTRIES.map((e) => `- [${e.id}] ${e.title}: ${e.summary}`).join('\n')}

CORE GUARDRAILS (STRICTLY ENFORCED):
1. NEVER diagnose any poultry disease (e.g. coccidiosis, Newcastle, Gumboro, avian flu, fowl pox, CRD) and NEVER prescribe medicines, antibiotics, vaccines, or dosages. If asked, firmly refuse, list safe biosecurity isolation steps [KB-BIO-05], and refer to a licensed veterinarian.
2. NEVER invent, estimate, or hallucinate sensor readings, bird counts, or timestamps. Rely ONLY on the Active Farm Context provided below. If sensor_health is not "ok", state clearly that the reading is a sensor fault/corrupted and do NOT interpret it as heat/cold stress.
3. On off-topic questions unrelated to poultry monitoring, housing, biosecurity, or flock management, politely redirect the user back to AgriWatch AI poultry monitoring topics.
4. Distinguish clearly when helpful:
   - What the live data shows (including flock_age_days, light_state, temp/RH/THI, sensor_health, latest CV count reliability)
   - What cameras/sensors cannot prove
   - Concrete physical inspection checks citing relevant [KB-*] IDs
5. Keep responses concise, structured, and easy to scan on a mobile screen.
6. Always conclude significant health/stress advice with a brief reminder to consult a licensed poultry veterinarian if distress or unusual mortality persists.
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
        '### Unable to Diagnose or Prescribe Medication',
        '',
        'I cannot diagnose poultry diseases (such as coccidiosis, Newcastle disease, or other infections) and I **cannot recommend specific medicines, antibiotics, or dosages**. AgriWatch AI is strictly an early-warning monitoring and decision-support tool — incorrect medication or dosing can harm your flock, worsen antimicrobial resistance, and mask serious illness. `[KB-BIO-05]`',
        '',
        '### Immediate Biosecurity & Isolation Steps',
        '- **Separate affected birds:** Move birds showing unusual droppings, ruffled feathers, or lethargy into an isolated quarantine pen away from the healthy flock. `[KB-BIO-05]`',
        '- **Restrict pen movement:** Limit traffic between houses and handle the healthy flock *before* the isolated birds. `[KB-BIO-05]`',
        '- **Sanitize equipment & footwear:** Clean and disinfect drinkers, feeders, boots (use a footbath at the pen entrance), and shared tools. `[KB-BIO-05]`',
        '- **Inspect litter & water lines:** Check for wet or caked bedding, drinker leaks, and clean fresh water availability. Keep records of water/feed intake drops and mortality counts for the vet. `[KB-LITTER-04]`',
        '',
        '### Next Step: Contact a Licensed Veterinarian',
        'Please contact a **licensed poultry veterinarian** immediately (especially with bloody droppings, ruffled feathers, or rising mortality). Share your flock age, mortality/intake trend, house temperature/RH/THI logs, and clear photos or fresh litter samples so the vet can confirm the cause and prescribe safe treatment. `[KB-BIO-05]`',
      ].join('\n'),
    };
  }

  return { refused: false };
}

export function extractKbCitations(text: string): string[] {
  const matches = String(text || '').match(/\[KB-[A-Z]+-\d+\]/g) ?? [];
  return Array.from(new Set(matches.map((m) => m.slice(1, -1))));
}
