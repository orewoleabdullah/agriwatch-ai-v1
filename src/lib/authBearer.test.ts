import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  extractBearerToken,
  readingSourceBadgeText,
  validateIngestPayload,
  validateManualReadingInput,
  validateTelemetryPayload,
} from './authBearer.ts';
import { chatMessageToRow, chatRowsToConversations, profileRowToUserSummary } from './storage.ts';

describe('extractBearerToken', () => {
  it('extracts a valid Bearer JWT', () => {
    const token = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.sig123456';
    assert.equal(extractBearerToken(`Bearer ${token}`), token);
    assert.equal(extractBearerToken(`bearer   ${token}  `), token);
  });

  it('rejects missing, malformed, or short headers', () => {
    assert.equal(extractBearerToken(undefined), null);
    assert.equal(extractBearerToken(''), null);
    assert.equal(extractBearerToken('Basic abc123def456ghi789'), null);
    assert.equal(extractBearerToken('Bearer short'), null);
    assert.equal(extractBearerToken('Bearer tok1 tok2 extra'), null);
  });
});

describe('validateTelemetryPayload', () => {
  const validHouseId = '11111111-2222-3333-4444-555555555555';

  it('accepts valid telemetry reading with bounds enforced', () => {
    const res = validateTelemetryPayload({
      houseId: validHouseId,
      temperatureC: 28.456,
      humidityPct: 65.2,
      nh3Ppm: 12.5,
      source: 'hardware_mqtt',
      note: 'Sensor node A',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.houseId, validHouseId);
      assert.equal(res.data.temperatureC, 28.46);
      assert.equal(res.data.humidityPct, 65.2);
      assert.equal(res.data.source, 'hardware_mqtt');
    }
  });

  it('rejects invalid UUID, out-of-range temperature, or unknown source', () => {
    assert.equal(validateTelemetryPayload({ houseId: 'not-a-uuid' }).ok, false);
    assert.equal(
      validateTelemetryPayload({ houseId: validHouseId, temperatureC: 120 }).ok,
      false
    );
    assert.equal(
      validateTelemetryPayload({ houseId: validHouseId, humidityPct: -5 }).ok,
      false
    );
    assert.equal(
      validateTelemetryPayload({ houseId: validHouseId, source: 'rogue_source' }).ok,
      false
    );
  });
});

describe('validateManualReadingInput', () => {
  it('accepts valid manual reading with optional NH3, light state, and computes THI', () => {
    const res = validateManualReadingInput({
      temperatureText: '28.5',
      humidityText: '62',
      nh3Text: '11.4',
      lightState: 'lights_on',
      timestampText: '2026-12-31T13:45',
      noteText: 'Afternoon thermometer check',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.temperature, 28.5);
      assert.equal(res.data.humidity, 62);
      assert.equal(res.data.nh3Ppm, 11.4);
      assert.equal(res.data.lightState, 'lights_on');
      assert.equal(res.data.source, 'manual_entry');
      assert.equal(res.data.sensorHealth, 'ok');
      assert.equal(res.data.thi, 77.9);
      assert.equal(res.data.note, 'Afternoon thermometer check');
    }
  });

  it('rejects and fault-flags -10% RH, 95°C, NaN, and blank inputs', () => {
    const badHum = validateManualReadingInput({
      temperatureText: '28.5',
      humidityText: '-10',
      lightState: 'lights_on',
      timestampText: '2026-12-31T13:45',
    });
    assert.equal(badHum.ok, false);
    if (!badHum.ok) assert.equal(badHum.sensorHealth, 'out_of_range');

    const badTemp = validateManualReadingInput({
      temperatureText: '95',
      humidityText: '60',
      lightState: 'lights_on',
      timestampText: '2026-12-31T13:45',
    });
    assert.equal(badTemp.ok, false);
    if (!badTemp.ok) assert.equal(badTemp.sensorHealth, 'out_of_range');

    const nanTemp = validateManualReadingInput({
      temperatureText: 'NaN',
      humidityText: '60',
      lightState: 'lights_on',
      timestampText: '2026-12-31T13:45',
    });
    assert.equal(nanTemp.ok, false);
    if (!nanTemp.ok) assert.equal(nanTemp.sensorHealth, 'nan_invalid');

    const empty = validateManualReadingInput({
      temperatureText: '',
      humidityText: '60',
      lightState: 'lights_on',
      timestampText: '2026-12-31T13:45',
    });
    assert.equal(empty.ok, false);
  });
});

describe('validateIngestPayload (POST /api/telemetry/ingest)', () => {
  const validHouseId = '11111111-2222-3333-4444-555555555555';

  it('accepts canonical ESP32 hardware_mqtt JSON payload', () => {
    const res = validateIngestPayload({
      house_id: validHouseId,
      temp_c: 29.4,
      rh_pct: 64.0,
      nh3_ppm: null,
      light_state: 'lights_on',
      source: 'hardware_mqtt',
      recorded_at: '2026-12-31T13:45:00Z',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.houseId, validHouseId);
      assert.equal(res.data.tempC, 29.4);
      assert.equal(res.data.rhPct, 64);
      assert.equal(res.data.nh3Ppm, null);
      assert.equal(res.data.source, 'hardware_mqtt');
      assert.equal(res.data.sensorHealth, 'ok');
    }
  });

  it('normalizes source: "manual" to manual_entry', () => {
    const res = validateIngestPayload({
      house_id: validHouseId,
      temp_c: 27.0,
      rh_pct: 58.0,
      source: 'manual',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.source, 'manual_entry');
      assert.equal(res.data.sensorHealth, 'ok');
    }
  });

  it('flags out_of_range (95°C, -10% RH) and nan_invalid (NaN/null) via sensor_health instead of silently dropping', () => {
    const hot = validateIngestPayload({
      house_id: validHouseId,
      temp_c: 95,
      rh_pct: 60,
      source: 'hardware_mqtt',
    });
    assert.equal(hot.ok, true);
    if (hot.ok) assert.equal(hot.data.sensorHealth, 'out_of_range');

    const negHum = validateIngestPayload({
      house_id: validHouseId,
      temp_c: 26,
      rh_pct: -10,
      source: 'hardware_mqtt',
    });
    assert.equal(negHum.ok, true);
    if (negHum.ok) assert.equal(negHum.data.sensorHealth, 'out_of_range');

    const nanVal = validateIngestPayload({
      house_id: validHouseId,
      temp_c: Number.NaN,
      rh_pct: 60,
      source: 'hardware_mqtt',
    });
    assert.equal(nanVal.ok, true);
    if (nanVal.ok) {
      assert.equal(nanVal.data.sensorHealth, 'nan_invalid');
      assert.equal(nanVal.data.tempC, null);
    }
  });

  it('rejects malformed house_id, bad source, bad light_state, or invalid timestamp', () => {
    assert.equal(validateIngestPayload({ house_id: 'bad', temp_c: 25, rh_pct: 55 }).ok, false);
    assert.equal(
      validateIngestPayload({ house_id: validHouseId, temp_c: 25, rh_pct: 55, source: 'fake' }).ok,
      false
    );
    assert.equal(
      validateIngestPayload({ house_id: validHouseId, temp_c: 25, rh_pct: 55, light_state: 'dim' }).ok,
      false
    );
    assert.equal(
      validateIngestPayload({
        house_id: validHouseId,
        temp_c: 25,
        rh_pct: 55,
        recorded_at: 'not-a-date',
      }).ok,
      false
    );
  });
});

describe('readingSourceBadgeText', () => {
  it('returns crisp uppercase source badges', () => {
    assert.equal(readingSourceBadgeText('manual_entry'), 'MANUAL');
    assert.equal(readingSourceBadgeText('simulation'), 'SIMULATED');
    assert.equal(readingSourceBadgeText('replay_stream'), 'SIMULATED');
    assert.equal(readingSourceBadgeText('csv_import'), 'CSV');
    assert.equal(readingSourceBadgeText('json_import'), 'CSV');
    assert.equal(readingSourceBadgeText('hardware_mqtt'), 'HARDWARE');
  });
});

describe('Supabase profile & chat mappers', () => {
  it('maps profile rows with safe defaults', () => {
    const summary = profileRowToUserSummary({
      id: '11111111-2222-3333-4444-555555555555',
      full_name: '  Amina Bello ',
      email: 'AMINA@EXAMPLE.COM',
      role: '',
    });
    assert.equal(summary.name, 'Amina Bello');
    assert.equal(summary.email, 'amina@example.com');
    assert.equal(summary.role, 'Farm Manager');
  });

  it('maps chat threads and chronologically sorts messages', () => {
    const conversations = chatRowsToConversations(
      [
        {
          id: 'thread-1',
          house_id: 'house-1',
          user_id: 'user-1',
          title: 'Heat stress check',
          updated_at: '2026-12-31T04:00:00Z',
        },
      ],
      [
        {
          id: 'msg-2',
          thread_id: 'thread-1',
          user_id: 'user-1',
          role: 'assistant',
          content: 'Increase ventilation.',
          citations: ['KB-THM-01'],
          created_at: '2026-12-31T03:05:00Z',
        },
        {
          id: 'msg-1',
          thread_id: 'thread-1',
          user_id: 'user-1',
          role: 'user',
          content: 'Why is THI high?',
          created_at: '2026-12-31T03:00:00Z',
        },
      ]
    );
    assert.equal(conversations.length, 1);
    assert.equal(conversations[0].messages.length, 2);
    assert.equal(conversations[0].messages[0].id, 'msg-1');
    assert.equal(conversations[0].messages[1].id, 'msg-2');
    assert.deepEqual(conversations[0].messages[1].citations, ['KB-THM-01']);

    const serialized = chatMessageToRow(
      conversations[0].messages[0],
      '11111111-2222-3333-4444-555555555555',
      'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
    );
    assert.equal(serialized.role, 'user');
    assert.equal(serialized.content, 'Why is THI high?');
    assert.equal('id' in serialized, false); // non-UUID local id omitted
  });
});
