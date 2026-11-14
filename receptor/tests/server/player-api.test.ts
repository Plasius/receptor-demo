import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { prisma } from "@/server/db/client";
import { POST as register } from "@/app/api/player/register/route";
import { GET as playlist } from "@/app/api/player/playlist/route";
import { POST as heartbeat } from "@/app/api/player/heartbeat/route";
import { POST as uploadLog } from "@/app/api/player/log/route";
import { readPlayerLog } from "@/server/signage/player-log";
import { POST as playlog } from "@/app/api/player/playlog/route";
import { POST as screenshot } from "@/app/api/player/screenshot/route";
import { SCREENSHOT_REQUEST_TTL_MS, SCREENSHOT_MAX_BYTES } from "@/server/signage/queries";
import { GET as media } from "@/app/api/player/media/[id]/route";
import { generateRegistrationToken } from "@/server/signage/player-auth";
import {
  createTestNetwork,
  createTestLocation,
  createTestDeviceType,
  createTestDevice,
  createTestClient,
  createTestBooking,
} from "./fixtures";

afterAll(async () => {
  await prisma.$disconnect();
});

const BASE = "http://localhost/api/player";

function post(url: string, body: unknown, secret?: string) {
  return new Request(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

function get(url: string, secret?: string, headers: Record<string, string> = {}) {
  return new Request(url, { headers: { ...(secret ? { Authorization: `Bearer ${secret}` } : {}), ...headers } });
}

/** A device carrying a fresh, unused registration token. */
async function provisionDevice(opts: { expiresAt?: Date; slotCount?: number } = {}) {
  const network = await createTestNetwork(opts.slotCount ?? 6);
  const location = await createTestLocation(network.id, "active");
  const deviceType = await createTestDeviceType();
  const device = await createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id });
  const token = generateRegistrationToken();
  await prisma.device.update({
    where: { id: device.id },
    data: {
      registrationToken: token,
      registrationTokenExpiresAt: opts.expiresAt ?? new Date(Date.now() + 7 * 24 * 3600_000),
    },
  });
  return { network, location, device, token };
}

/** Provision and register in one step, returning the live bearer secret. */
async function registeredDevice(opts: { slotCount?: number } = {}) {
  const ctx = await provisionDevice(opts);
  const res = await register(post(`${BASE}/register`, { registrationToken: ctx.token }));
  const body = await res.json();
  return { ...ctx, secret: body.deviceSecret as string };
}

describe("POST /api/player/register", () => {
  it("exchanges a valid token for a secret and marks the device registered", async () => {
    const { token, device } = await provisionDevice();
    const res = await register(post(`${BASE}/register`, { registrationToken: token }));
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.deviceId).toBe(device.id);
    expect(typeof body.deviceSecret).toBe("string");
    expect(body.deviceSecret.length).toBeGreaterThan(20);

    const after = await prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(after.registeredAt).not.toBeNull();
    expect(after.registrationTokenUsedAt).not.toBeNull();
    // Only the hash is persisted — the plaintext secret exists solely in the response.
    expect(after.playerSecretHash).not.toBeNull();
    expect(after.playerSecretHash).not.toBe(body.deviceSecret);
  });

  it("refuses to reuse a token (409) so a leaked token cannot mint a second credential", async () => {
    const { token } = await provisionDevice();
    await register(post(`${BASE}/register`, { registrationToken: token }));
    const second = await register(post(`${BASE}/register`, { registrationToken: token }));
    expect(second.status).toBe(409);
  });

  it("lets only one of two simultaneous registrations with the same token win", async () => {
    const { token } = await provisionDevice();
    const results = await Promise.all([
      register(post(`${BASE}/register`, { registrationToken: token })),
      register(post(`${BASE}/register`, { registrationToken: token })),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("rejects an expired token with 410", async () => {
    const { token } = await provisionDevice({ expiresAt: new Date(Date.now() - 1000) });
    const res = await register(post(`${BASE}/register`, { registrationToken: token }));
    expect(res.status).toBe(410);
  });

  it("rejects an unknown token with 401", async () => {
    const res = await register(post(`${BASE}/register`, { registrationToken: "not-a-real-token" }));
    expect(res.status).toBe(401);
  });

  it("rejects a deactivated device with 403", async () => {
    const { token, device } = await provisionDevice();
    await prisma.device.update({ where: { id: device.id }, data: { active: false } });
    const res = await register(post(`${BASE}/register`, { registrationToken: token }));
    expect(res.status).toBe(403);
  });

  it("rejects a malformed body with 422", async () => {
    const res = await register(post(`${BASE}/register`, { nope: true }));
    expect(res.status).toBe(422);
  });
});

describe("player authentication", () => {
  it("rejects a request with no bearer token", async () => {
    expect((await playlist(get(`${BASE}/playlist`))).status).toBe(401);
  });

  it("rejects an unknown bearer token", async () => {
    expect((await playlist(get(`${BASE}/playlist`, "totally-wrong"))).status).toBe(401);
  });

  it("rejects a revoked credential — clearing the hash locks the device out", async () => {
    const { secret, device } = await registeredDevice();
    expect((await playlist(get(`${BASE}/playlist`, secret))).status).toBe(200);

    await prisma.device.update({ where: { id: device.id }, data: { playerSecretHash: null } });
    expect((await playlist(get(`${BASE}/playlist`, secret))).status).toBe(401);
  });

  it("rejects a deactivated device with 403 rather than 401", async () => {
    const { secret, device } = await registeredDevice();
    await prisma.device.update({ where: { id: device.id }, data: { active: false } });
    const res = await playlist(get(`${BASE}/playlist`, secret));
    expect(res.status).toBe(403);
  });
});

describe("GET /api/player/playlist", () => {
  it("with nothing booked, returns no slots and an empty loop — no automatic fill", async () => {
    const { secret } = await registeredDevice();
    const body = await (await playlist(get(`${BASE}/playlist`, secret))).json();

    expect(body.slots).toEqual([]);
    expect(body.loop).toMatchObject({ slotCount: 0, slotDurationSec: 10, loopDurationSec: 0, playsPerHourPerSlot: 0 });
    expect(typeof body.nextPollSeconds).toBe("number");
  });

  it("leaves unbooked slots out: two bookings make a 20 s loop, each played 180 times an hour", async () => {
    const { secret, network } = await registeredDevice();
    const client = await createTestClient();
    for (const slotIndex of [1, 4]) {
      await createTestBooking({
        networkId: network.id,
        clientId: client.id,
        slotIndex,
        startDate: new Date(Date.now() - 86_400_000),
        endDate: new Date(Date.now() + 86_400_000),
      });
    }
    const body = await (await playlist(get(`${BASE}/playlist`, secret))).json();

    expect(body.slots.map((s: { slotIndex: number; startOffsetSec: number; kind: string }) => [s.slotIndex, s.startOffsetSec, s.kind])).toEqual([
      [1, 0, "direct"],
      [4, 10, "direct"],
    ]);
    expect(body.loop).toMatchObject({ slotCount: 2, loopDurationSec: 20, playsPerHourPerSlot: 180 });
    // Removed fields: no fallbackMedia, no bookingId alias.
    expect(body.slots.every((s: object) => !("fallbackMedia" in s) && !("bookingId" in s))).toBe(true);
  });

  it("keeps playlistVersion stable while nothing changes, and moves when a booking appears", async () => {
    const { secret, network } = await registeredDevice();
    const first = await (await playlist(get(`${BASE}/playlist`, secret))).json();
    const second = await (await playlist(get(`${BASE}/playlist`, secret))).json();
    expect(second.playlistVersion).toBe(first.playlistVersion);

    const client = await createTestClient();
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: new Date(Date.now() - 86_400_000),
      endDate: new Date(Date.now() + 86_400_000),
    });

    const third = await (await playlist(get(`${BASE}/playlist`, secret))).json();
    expect(third.playlistVersion).not.toBe(first.playlistVersion);
    expect(third.slots[0].kind).toBe("direct");
  });
});

describe("POST /api/player/heartbeat", () => {
  it("remembers since when a playback error has been reported, and forgets it once cleared", async () => {
    const { secret, device } = await registeredDevice();
    const since = async () => (await prisma.device.findUniqueOrThrow({ where: { id: device.id } })).playbackErrorSince;
    await heartbeat(post(`${BASE}/heartbeat`, { lastPlaybackError: "NOTHING_RENDERED: slot 0" }, secret));
    const first = await since();
    expect(first).not.toBeNull();
    await heartbeat(post(`${BASE}/heartbeat`, { lastPlaybackError: "NOTHING_RENDERED: slot 1" }, secret));
    expect((await since())?.getTime()).toBe(first!.getTime());
    await heartbeat(post(`${BASE}/heartbeat`, { lastPlaybackError: null }, secret));
    expect(await since()).toBeNull();
  });

  it("records the uptime block for the history (and nothing about credentials)", async () => {
    const { secret, device } = await registeredDevice();
    const before = await prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect((await heartbeat(post(`${BASE}/heartbeat`, {}, secret))).status).toBe(200);
    expect(await prisma.deviceUptimeBucket.count({ where: { deviceId: device.id } })).toBe(1);
    const after = await prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(after.playerSecretHash).toBe(before.playerSecretHash);
    expect(after.registeredAt?.getTime()).toBe(before.registeredAt?.getTime());
  });


  it("stores the asset register and tamper events, acknowledging the events", async () => {
    const { secret, device } = await registeredDevice();
    const events = [{ id: "ev-1", type: "power_loss", at: "2026-10-29T08:00:00Z" }];
    const res = await heartbeat(post(`${BASE}/heartbeat`, { hardware: { serial: "SN-1", ethMac: "AA:00:00:00:00:01" }, events }, secret));
    expect((await res.json()).acceptedEventIds).toEqual(["ev-1"]);
    const after = await prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(after).toMatchObject({ hwSerial: "SN-1", hwEthMac: "aa:00:00:00:00:01" });
    expect(await prisma.deviceEvent.count({ where: { deviceId: device.id } })).toBe(1);
    // Older players send neither field and get no acceptedEventIds.
    expect((await (await heartbeat(post(`${BASE}/heartbeat`, {}, secret))).json()).acceptedEventIds).toBeUndefined();
  });

  it("records liveness and self-reported health", async () => {
    const { secret, device } = await registeredDevice();
    const res = await heartbeat(
      post(`${BASE}/heartbeat`, {
        sentAt: new Date().toISOString(),
        appVersion: "1.2.3",
        uptimeSec: 1000,
        freeStorageBytes: 5_000_000_000,
        screenOn: true,
        networkType: "wifi",
      }, secret),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.clockDriftWarning).toBe(false);
    expect(typeof body.playlistVersion).toBe("string");

    const after = await prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(after.lastSeenAt).not.toBeNull();
    expect(after.playerAppVersion).toBe("1.2.3");
    expect(after.lastNetworkType).toBe("wifi");
    expect(after.lastFreeStorageBytes).toBe(BigInt(5_000_000_000));
  });

  it("flags a drifting device clock, which would otherwise corrupt play-log timestamps (FM-30)", async () => {
    const { secret, device } = await registeredDevice();
    const skewed = new Date(Date.now() - 10 * 60_000).toISOString();
    const body = await (await heartbeat(post(`${BASE}/heartbeat`, { sentAt: skewed }, secret))).json();

    expect(body.clockDriftWarning).toBe(true);
    expect(body.clockOffsetSec).toBeGreaterThan(500);

    const after = await prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(after.lastClockOffsetSec).toBeGreaterThan(500);
  });

  it("still counts as liveness when the body is empty", async () => {
    const { secret } = await registeredDevice();
    const req = new Request(`${BASE}/heartbeat`, { method: "POST", headers: { Authorization: `Bearer ${secret}` } });
    expect((await heartbeat(req)).status).toBe(200);
  });
});

describe("POST /api/player/playlog", () => {
  const hourAgo = () => {
    const d = new Date(Date.now() - 3600_000);
    d.setUTCMinutes(0, 0, 0);
    return d;
  };

  it("creates one row for a reported hour", async () => {
    const { secret, device } = await registeredDevice();
    const hourStart = hourAgo();
    const res = await playlog(
      post(`${BASE}/playlog`, { entries: [{ hourStart: hourStart.toISOString(), slotIndex: 0, playCount: 60, playedMs: 600000 }] }, secret),
    );
    const body = await res.json();
    expect(body).toMatchObject({ created: 1, updated: 0, rejected: [] });

    const rows = await prisma.playLog.findMany({ where: { deviceId: device.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].playCount).toBe(60);
  });

  it("is idempotent: replaying the same hour never double-counts", async () => {
    const { secret, device } = await registeredDevice();
    const entry = { hourStart: hourAgo().toISOString(), slotIndex: 1, playCount: 60, playedMs: 600000 };

    // A device coming back from an outage may resend, and may resend again if
    // the acknowledgement is lost. Neither may inflate the evidence.
    for (let i = 0; i < 4; i++) {
      await playlog(post(`${BASE}/playlog`, { entries: [entry] }, secret));
    }

    const rows = await prisma.playLog.findMany({ where: { deviceId: device.id, slotIndex: 1 } });
    expect(rows).toHaveLength(1);
    expect(rows[0].playCount).toBe(60);
  });

  it("reports a replay as updated rather than created", async () => {
    const { secret } = await registeredDevice();
    const entry = { hourStart: hourAgo().toISOString(), slotIndex: 2, playCount: 60, playedMs: 600000 };
    const first = await (await playlog(post(`${BASE}/playlog`, { entries: [entry] }, secret))).json();
    const second = await (await playlog(post(`${BASE}/playlog`, { entries: [entry] }, secret))).json();
    expect(first).toMatchObject({ created: 1, updated: 0 });
    expect(second).toMatchObject({ created: 0, updated: 1 });
  });

  it("lets a device correct its own earlier figure for the same hour", async () => {
    const { secret, device } = await registeredDevice();
    const hourStart = hourAgo().toISOString();
    await playlog(post(`${BASE}/playlog`, { entries: [{ hourStart, slotIndex: 3, playCount: 58, playedMs: 580000 }] }, secret));
    await playlog(post(`${BASE}/playlog`, { entries: [{ hourStart, slotIndex: 3, playCount: 60, playedMs: 600000 }] }, secret));

    const row = await prisma.playLog.findFirstOrThrow({ where: { deviceId: device.id, slotIndex: 3 } });
    expect(row.playCount).toBe(60);
  });

  it("accepts a large backlog from a long outage in one batch", async () => {
    const { secret, device } = await registeredDevice();
    const base = hourAgo().getTime();
    const entries = Array.from({ length: 48 }, (_, i) => ({
      hourStart: new Date(base - i * 3600_000).toISOString(),
      slotIndex: 0,
      playCount: 60,
      playedMs: 600000,
    }));

    const body = await (await playlog(post(`${BASE}/playlog`, { entries }, secret))).json();
    expect(body.created).toBe(48);
    expect(body.rejected).toEqual([]);
    expect(await prisma.playLog.count({ where: { deviceId: device.id } })).toBe(48);
  });

  it("rejects out-of-window and misaligned hours without discarding the valid ones", async () => {
    const { secret, device } = await registeredDevice();
    const valid = hourAgo();
    const future = new Date(Date.now() + 5 * 3600_000);
    future.setUTCMinutes(0, 0, 0);
    const tooOld = new Date(Date.now() - 70 * 24 * 3600_000);
    tooOld.setUTCMinutes(0, 0, 0);
    const misaligned = new Date(Date.now() - 2 * 3600_000);
    misaligned.setUTCMinutes(30, 0, 0);

    const body = await (
      await playlog(
        post(`${BASE}/playlog`, {
          entries: [
            { hourStart: valid.toISOString(), slotIndex: 0, playCount: 60, playedMs: 600000 },
            { hourStart: future.toISOString(), slotIndex: 0, playCount: 60, playedMs: 600000 },
            { hourStart: tooOld.toISOString(), slotIndex: 0, playCount: 60, playedMs: 600000 },
            { hourStart: misaligned.toISOString(), slotIndex: 0, playCount: 60, playedMs: 600000 },
          ],
        }, secret),
      )
    ).json();

    expect(body.created).toBe(1);
    expect(body.rejected.map((r: { reason: string }) => r.reason)).toEqual([
      "future_hour",
      "older_than_retention",
      "not_hour_aligned",
    ]);
    expect(await prisma.playLog.count({ where: { deviceId: device.id } })).toBe(1);
  });

  it("rejects a slot index outside the network's configured loop", async () => {
    const { secret } = await registeredDevice({ slotCount: 4 });
    const body = await (
      await playlog(
        post(`${BASE}/playlog`, { entries: [{ hourStart: hourAgo().toISOString(), slotIndex: 9, playCount: 1, playedMs: 1 }] }, secret),
      )
    ).json();
    expect(body.rejected[0].reason).toBe("slot_index_out_of_range");
  });

  it("still records a play whose booking has since been deleted", async () => {
    const { secret, device } = await registeredDevice();
    const body = await (
      await playlog(
        post(`${BASE}/playlog`, {
          entries: [{ hourStart: hourAgo().toISOString(), slotIndex: 0, bookingId: "deleted-booking", playCount: 60, playedMs: 600000 }],
        }, secret),
      )
    ).json();

    expect(body.created).toBe(1);
    const row = await prisma.playLog.findFirstOrThrow({ where: { deviceId: device.id } });
    expect(row.campaignId).toBeNull();
    // The network is denormalised, so the evidence stays attributable.
    expect(row.networkId).not.toBeNull();
  });
});

describe("GET /api/player/media/[id]", () => {
  async function storedAsset() {
    const dir = mkdtempSync(path.join(tmpdir(), "receptor-media-test-"));
    // Unique per call: contentHash is a unique column, so a constant payload
    // would collide as soon as a second test asks for an asset.
    const bytes = Buffer.from(`fake creative payload for range testing ${randomUUID()}`, "utf-8");
    const contentHash = createHash("sha256").update(bytes).digest("hex");
    const storagePath = path.join(dir, `${contentHash}.mp4`);
    writeFileSync(storagePath, bytes);

    const asset = await prisma.mediaAsset.create({
      data: {
        filename: "test.mp4",
        contentHash,
        mimeType: "video/mp4",
        sizeBytes: bytes.length,
        storagePath,
        mediaType: "video",
        durationSec: 10,
        widthPx: 1920,
        heightPx: 1080,
      },
    });
    return { asset, bytes };
  }

  it("serves the file with its content hash as ETag", async () => {
    const { secret } = await registeredDevice();
    const { asset, bytes } = await storedAsset();

    const res = await media(get(`${BASE}/media/${asset.id}`, secret), { params: Promise.resolve({ id: asset.id }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toBe(`"${asset.contentHash}"`);
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(bytes);
  });

  it("returns 304 when the player already holds the current bytes", async () => {
    const { secret } = await registeredDevice();
    const { asset } = await storedAsset();

    const res = await media(
      get(`${BASE}/media/${asset.id}`, secret, { "If-None-Match": `"${asset.contentHash}"` }),
      { params: Promise.resolve({ id: asset.id }) },
    );
    expect(res.status).toBe(304);
  });

  it("serves a byte range so an interrupted download can resume", async () => {
    const { secret } = await registeredDevice();
    const { asset, bytes } = await storedAsset();

    const res = await media(get(`${BASE}/media/${asset.id}`, secret, { Range: "bytes=0-9" }), {
      params: Promise.resolve({ id: asset.id }),
    });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes 0-9/${bytes.length}`);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(bytes.subarray(0, 10));
  });

  it("rejects an unsatisfiable range with 416", async () => {
    const { secret } = await registeredDevice();
    const { asset } = await storedAsset();
    const res = await media(get(`${BASE}/media/${asset.id}`, secret, { Range: "bytes=99999-100000" }), {
      params: Promise.resolve({ id: asset.id }),
    });
    expect(res.status).toBe(416);
  });

  it("returns 503, not 404, when the row exists but the file is gone — a restore that missed the media archive", async () => {
    const { secret } = await registeredDevice();
    const asset = await prisma.mediaAsset.create({
      data: {
        filename: "missing.mp4",
        contentHash: createHash("sha256").update(`missing-${Date.now()}`).digest("hex"),
        mimeType: "video/mp4",
        sizeBytes: 10,
        storagePath: "/nonexistent/path/missing.mp4",
        mediaType: "video",
        durationSec: 10,
        widthPx: 1920,
        heightPx: 1080,
      },
    });
    const res = await media(get(`${BASE}/media/${asset.id}`, secret), { params: Promise.resolve({ id: asset.id }) });
    expect(res.status).toBe(503);
  });

  it("requires authentication", async () => {
    const { asset } = await storedAsset();
    const res = await media(get(`${BASE}/media/${asset.id}`), { params: Promise.resolve({ id: asset.id }) });
    expect(res.status).toBe(401);
  });
});

describe("on-demand screenshot", () => {
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 1)]);

  function upload(secret: string, requestId: string | null, body: Buffer = JPEG) {
    return new Request(`${BASE}/screenshot`, {
      method: "POST",
      headers: {
        "Content-Type": "image/jpeg",
        Authorization: `Bearer ${secret}`,
        ...(requestId ? { "X-Request-Id": requestId } : {}),
      },
      body: new Uint8Array(body),
    });
  }

  async function raise(deviceId: string, requestedAt = new Date()) {
    await prisma.device.update({
      where: { id: deviceId },
      data: { screenshotRequestId: "req-1", screenshotRequestedAt: requestedAt },
    });
  }

  it("sends no command until an operator requests one", async () => {
    const { secret } = await registeredDevice();
    const body = await (await heartbeat(post(`${BASE}/heartbeat`, {}, secret))).json();
    expect(body.commands).toEqual([]);
  });

  it("hands the pending request to the device on its heartbeat, then stores the upload and clears the command", async () => {
    const { secret, device } = await registeredDevice();
    await raise(device.id);

    const hb = await (await heartbeat(post(`${BASE}/heartbeat`, {}, secret))).json();
    expect(hb.commands).toEqual([{ type: "screenshot", requestId: "req-1", width: 960, height: 540 }]);

    const res = await screenshot(upload(secret, "req-1"));
    expect(res.status).toBe(200);

    const stored = await prisma.deviceScreenshot.findUnique({ where: { deviceId: device.id } });
    expect(stored?.requestId).toBe("req-1");
    expect(Buffer.from(stored!.bytes).equals(JPEG)).toBe(true);

    const after = await (await heartbeat(post(`${BASE}/heartbeat`, {}, secret))).json();
    expect(after.commands).toEqual([]);
  });

  it("overwrites the previous screenshot rather than accumulating rows", async () => {
    const { secret, device } = await registeredDevice();
    await raise(device.id);
    await screenshot(upload(secret, "req-1"));
    await raise(device.id);
    await screenshot(upload(secret, "req-1", Buffer.concat([JPEG, Buffer.from([9])])));
    expect(await prisma.deviceScreenshot.count({ where: { deviceId: device.id } })).toBe(1);
  });

  it("refuses an unsolicited upload and one echoing the wrong request id", async () => {
    const { secret, device } = await registeredDevice();
    expect((await screenshot(upload(secret, "req-1"))).status).toBe(409);
    await raise(device.id);
    expect((await screenshot(upload(secret, "other"))).status).toBe(409);
    expect(await prisma.deviceScreenshot.count({ where: { deviceId: device.id } })).toBe(0);
  });

  it("does not hand out or accept a request older than the TTL", async () => {
    const { secret, device } = await registeredDevice();
    await raise(device.id, new Date(Date.now() - SCREENSHOT_REQUEST_TTL_MS - 1000));
    const hb = await (await heartbeat(post(`${BASE}/heartbeat`, {}, secret))).json();
    expect(hb.commands).toEqual([]);
    expect((await screenshot(upload(secret, "req-1"))).status).toBe(409);
  });

  it("rejects a missing request id, a non-JPEG body and an oversized body", async () => {
    const { secret, device } = await registeredDevice();
    await raise(device.id);
    expect((await screenshot(upload(secret, null))).status).toBe(422);
    expect((await screenshot(upload(secret, "req-1", Buffer.from("not a jpeg at all")))).status).toBe(422);
    const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(SCREENSHOT_MAX_BYTES)]);
    expect((await screenshot(upload(secret, "req-1", big))).status).toBe(413);
    // Rejected uploads leave the request pending so the device can retry.
    expect((await prisma.device.findUnique({ where: { id: device.id } }))?.screenshotRequestId).toBe("req-1");
  });

  it("requires a valid device credential", async () => {
    expect((await screenshot(upload("bogus", "req-1"))).status).toBe(401);
  });
});

describe("Full HD playback", () => {
  /** An old 2160×3840 master plus its uniform 1080×1920 copy, both with real files. */
  async function masterWithRendition() {
    const dir = mkdtempSync(path.join(tmpdir(), "receptor-rendition-test-"));
    const file = (label: string) => {
      const bytes = Buffer.from(`${label} ${randomUUID()}`, "utf-8");
      const contentHash = createHash("sha256").update(bytes).digest("hex");
      const storagePath = path.join(dir, `${contentHash}.mp4`);
      writeFileSync(storagePath, bytes);
      return { bytes, contentHash, storagePath, sizeBytes: bytes.length };
    };
    const m = file("uhd master");
    const master = await prisma.mediaAsset.create({
      data: {
        filename: "master.mp4",
        contentHash: m.contentHash,
        mimeType: "video/mp4",
        sizeBytes: m.sizeBytes,
        storagePath: m.storagePath,
        mediaType: "video",
        durationSec: 10,
        widthPx: 2160,
        heightPx: 3840,
      },
    });
    const r = file("fhd rendition");
    const rendition = await prisma.mediaRendition.create({
      data: {
        mediaAssetId: master.id,
        widthPx: 1080,
        heightPx: 1920,
        contentHash: r.contentHash,
        mimeType: "video/mp4",
        sizeBytes: r.sizeBytes,
        storagePath: r.storagePath,
        normalized: true,
      },
    });
    return { master, rendition, renditionBytes: r.bytes };
  }

  async function screenWithCampaign(resolution: { w: number; h: number }) {
    const ctx = await registeredDevice();
    await prisma.device.update({
      where: { id: ctx.device.id },
      data: { resolutionWidth: resolution.w, resolutionHeight: resolution.h },
    });
    const files = await masterWithRendition();
    const client = await createTestClient();
    const now = Date.now();
    const campaign = await createTestBooking({
      networkId: ctx.network.id,
      clientId: client.id,
      slotIndex: 0,
      startDate: new Date(now - 24 * 3600_000),
      endDate: new Date(now + 24 * 3600_000),
    });
    await prisma.campaign.update({ where: { id: campaign.id }, data: { mediaAssetId: files.master.id } });
    return { ...ctx, ...files };
  }

  it("sends the Full HD copy under its own id, whatever the panel's resolution, with one version", async () => {
    const panel4k = await screenWithCampaign({ w: 2160, h: 3840 });
    const body = await (await playlist(get(`${BASE}/playlist`, panel4k.secret))).json();
    expect(body.slots[0].media).toMatchObject({
      id: panel4k.rendition.id,
      url: `/api/player/media/${panel4k.rendition.id}`,
      contentHash: panel4k.rendition.contentHash,
      widthPx: 1080,
      heightPx: 1920,
    });

    // Changing the panel's resolution changes nothing the player sees: no new version, no download.
    await prisma.device.update({ where: { id: panel4k.device.id }, data: { resolutionWidth: 1080, resolutionHeight: 1920 } });
    const after = await (await playlist(get(`${BASE}/playlist`, panel4k.secret))).json();
    expect(after.playlistVersion).toBe(body.playlistVersion);
    expect(after.slots[0].media.id).toBe(panel4k.rendition.id);
  });

  it("never sends a master above Full HD, even to a 4K panel", async () => {
    const { secret, master, rendition } = await screenWithCampaign({ w: 2160, h: 3840 });
    await prisma.mediaRendition.delete({ where: { id: rendition.id } });
    const body = await (await playlist(get(`${BASE}/playlist`, secret))).json();
    expect(JSON.stringify(body)).not.toContain(master.id);
  });

  it("serves a rendition's bytes by its id", async () => {
    const { secret, rendition, renditionBytes } = await screenWithCampaign({ w: 1080, h: 1920 });
    const res = await media(get(`${BASE}/media/${rendition.id}`, secret), { params: Promise.resolve({ id: rendition.id }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toBe(`"${rendition.contentHash}"`);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(renditionBytes);
  });

  it("records proof of play against the creative when the player reports a rendition id", async () => {
    const { secret, device, master, rendition } = await screenWithCampaign({ w: 1080, h: 1920 });
    const hourStart = new Date(Date.now() - 3600_000);
    hourStart.setUTCMinutes(0, 0, 0);
    await playlog(
      post(
        `${BASE}/playlog`,
        {
          entries: [
            { hourStart: hourStart.toISOString(), slotIndex: 0, playCount: 60, playedMs: 600000, mediaAssetId: rendition.id },
          ],
        },
        secret,
      ),
    );
    const row = await prisma.playLog.findFirstOrThrow({ where: { deviceId: device.id } });
    expect(row.mediaAssetId).toBe(master.id);
  });
});

describe("remote volume (heartbeat setVolume, player v67+)", () => {
  async function withPendingVolume(percent: number, requestedAt = new Date()) {
    const ctx = await registeredDevice();
    await prisma.device.update({
      where: { id: ctx.device.id },
      data: { volumeRequestId: `vol-${randomUUID()}`, volumeRequestPercent: percent, volumeRequestedAt: requestedAt },
    });
    const device = await prisma.device.findUniqueOrThrow({ where: { id: ctx.device.id } });
    return { ...ctx, requestId: device.volumeRequestId! };
  }

  it("repeats the setVolume command on every heartbeat until the player confirms it", async () => {
    const { secret, requestId } = await withPendingVolume(35);
    for (let i = 0; i < 2; i++) {
      const hb = await (await heartbeat(post(`${BASE}/heartbeat`, {}, secret))).json();
      expect(hb.commands).toContainEqual({ type: "setVolume", requestId, percent: 35 });
    }
  });

  it("clears the command when appliedVolumeRequestId matches, and stores the reported level", async () => {
    const { secret, device, requestId } = await withPendingVolume(35);
    const hb = await (
      await heartbeat(post(`${BASE}/heartbeat`, { audioPercent: 35, appliedVolumeRequestId: requestId }, secret))
    ).json();
    expect(hb.commands.some((c: { type: string }) => c.type === "setVolume")).toBe(false);
    const after = await prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(after.audioPercent).toBe(35);
    expect(after.volumeRequestId).toBeNull();
  });

  it("does not let a stale confirmation cancel a newer command", async () => {
    const { secret, requestId } = await withPendingVolume(80);
    const hb = await (
      await heartbeat(post(`${BASE}/heartbeat`, { audioPercent: 35, appliedVolumeRequestId: "an-older-request" }, secret))
    ).json();
    expect(hb.commands).toContainEqual({ type: "setVolume", requestId, percent: 80 });
  });

  it("keeps a technician's on-site change (audioPercent) without any pending command", async () => {
    const { secret, device } = await registeredDevice();
    await heartbeat(post(`${BASE}/heartbeat`, { audioPercent: 0 }, secret));
    expect((await prisma.device.findUniqueOrThrow({ where: { id: device.id } })).audioPercent).toBe(0);
  });

  it("drops a command the player has not confirmed within 5 minutes", async () => {
    const { secret } = await withPendingVolume(50, new Date(Date.now() - 6 * 60_000));
    const hb = await (await heartbeat(post(`${BASE}/heartbeat`, {}, secret))).json();
    expect(hb.commands.some((c: { type: string }) => c.type === "setVolume")).toBe(false);
  });

  it("still accepts heartbeats from older players without the new fields", async () => {
    const { secret } = await registeredDevice();
    const res = await heartbeat(post(`${BASE}/heartbeat`, { appVersion: "60" }, secret));
    expect(res.status).toBe(200);
  });

  it("rejects an out-of-range audioPercent", async () => {
    const { secret } = await registeredDevice();
    const res = await heartbeat(post(`${BASE}/heartbeat`, { audioPercent: 140 }, secret));
    expect(res.status).toBe(422);
  });
});

describe("upcoming (pre-loaded future loops)", () => {
  const dayMs = 24 * 3600_000;

  async function screenWithSchedule() {
    const { budapestDay } = await import("@/lib/budapest-time");
    const ctx = await registeredDevice();
    const today = budapestDay(new Date());
    const day = (n: number) => new Date(today.getTime() + n * dayMs);
    const client = await createTestClient();
    const now = await createTestBooking({
      networkId: ctx.network.id, clientId: client.id, slotIndex: 0, startDate: day(-1), endDate: day(5), mediaName: "Most futó",
    });
    const november = await createTestBooking({
      networkId: ctx.network.id, clientId: client.id, slotIndex: 1, startDate: day(5), endDate: day(20), mediaName: "Novemberi",
    });
    return { ...ctx, now, november, day };
  }

  it("carries each future loop from 00:00 Budapest, while the top level stays what plays now", async () => {
    const { budapestDayStart } = await import("@/lib/budapest-time");
    const { secret, now, november, day } = await screenWithSchedule();
    const body = await (await playlist(get(`${BASE}/playlist`, secret))).json();

    expect(body.slots.map((s: { campaignId: string }) => s.campaignId)).toEqual([now.id]);
    expect(body.upcoming).toHaveLength(2);
    expect(body.upcoming[0].effectiveFrom).toBe(budapestDayStart(day(5)).toISOString());
    expect(body.upcoming[0].slots.map((s: { campaignId: string }) => s.campaignId)).toEqual([november.id]);
    expect(body.upcoming[0].loop).toMatchObject({ slotCount: 1, loopDurationSec: 10, playsPerHourPerSlot: 360 });
    expect(body.upcoming[1].effectiveFrom).toBe(budapestDayStart(day(20)).toISOString());
    expect(body.upcoming[1].slots).toEqual([]);
  });

  it("makes upcoming media downloadable now, before the campaign starts", async () => {
    const { secret, network, day } = await screenWithSchedule();
    const dir = mkdtempSync(path.join(tmpdir(), "receptor-upcoming-"));
    const bytes = Buffer.from(`future creative ${randomUUID()}`);
    const contentHash = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(path.join(dir, "f.mp4"), bytes);
    const asset = await prisma.mediaAsset.create({
      data: { filename: "future.mp4", contentHash, mimeType: "video/mp4", sizeBytes: bytes.length, storagePath: path.join(dir, "f.mp4"), mediaType: "video", durationSec: 10, widthPx: 1920, heightPx: 1080 },
    });
    const later = await createTestBooking({
      networkId: network.id, clientId: (await createTestClient()).id, slotIndex: 2, startDate: day(10), endDate: day(15),
    });
    await prisma.campaign.update({ where: { id: later.id }, data: { mediaAssetId: asset.id } });

    const body = await (await playlist(get(`${BASE}/playlist`, secret))).json();
    const ids = body.upcoming.flatMap((u: { slots: { media: { id: string } | null }[] }) => u.slots.map((s) => s.media?.id));
    expect(ids).toContain(asset.id);
    const res = await media(get(`${BASE}/media/${asset.id}`, secret), { params: Promise.resolve({ id: asset.id }) });
    expect(res.status).toBe(200);
  });

  it("changes the top-level version when only the future changes, and the heartbeat agrees", async () => {
    const { secret, network, day } = await screenWithSchedule();
    const before = await (await playlist(get(`${BASE}/playlist`, secret))).json();
    await createTestBooking({
      networkId: network.id, clientId: (await createTestClient()).id, slotIndex: 3, startDate: day(30), endDate: day(40),
    });
    const after = await (await playlist(get(`${BASE}/playlist`, secret))).json();
    expect(after.playlistVersion).not.toBe(before.playlistVersion);
    expect(after.slots).toEqual(before.slots); // what plays now is unchanged
    const hb = await (await heartbeat(post(`${BASE}/heartbeat`, {}, secret))).json();
    expect(hb.playlistVersion).toBe(after.playlistVersion);
  });

  it("sends an empty upcoming list when nothing changes within 60 days", async () => {
    const { secret } = await registeredDevice();
    const body = await (await playlist(get(`${BASE}/playlist`, secret))).json();
    expect(body.upcoming).toEqual([]);
  });
});

describe("remote brightness (heartbeat setBrightness)", () => {
  async function withPendingBrightness(percent: number, requestedAt = new Date()) {
    const ctx = await registeredDevice();
    await prisma.device.update({
      where: { id: ctx.device.id },
      data: { brightnessRequestId: `bri-${randomUUID()}`, brightnessRequestPercent: percent, brightnessRequestedAt: requestedAt },
    });
    const device = await prisma.device.findUniqueOrThrow({ where: { id: ctx.device.id } });
    return { ...ctx, requestId: device.brightnessRequestId! };
  }

  it("repeats setBrightness until confirmed, then stores the reported level", async () => {
    const { secret, device, requestId } = await withPendingBrightness(70);
    const first = await (await heartbeat(post(`${BASE}/heartbeat`, {}, secret))).json();
    expect(first.commands).toContainEqual({ type: "setBrightness", requestId, percent: 70 });
    const done = await (
      await heartbeat(post(`${BASE}/heartbeat`, { brightnessPercent: 70, appliedBrightnessRequestId: requestId }, secret))
    ).json();
    expect(done.commands.some((c: { type: string }) => c.type === "setBrightness")).toBe(false);
    const after = await prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(after.brightnessPercent).toBe(70);
    expect(after.brightnessRequestId).toBeNull();
  });

  it("keeps volume and brightness commands independent", async () => {
    const { secret, device, requestId } = await withPendingBrightness(40);
    await prisma.device.update({
      where: { id: device.id },
      data: { volumeRequestId: "vol-x", volumeRequestPercent: 20, volumeRequestedAt: new Date() },
    });
    const hb = await (
      await heartbeat(post(`${BASE}/heartbeat`, { audioPercent: 20, appliedVolumeRequestId: "vol-x" }, secret))
    ).json();
    expect(hb.commands).toEqual([{ type: "setBrightness", requestId, percent: 40 }]);
  });

  it("ignores a stale confirmation and expires after 5 minutes", async () => {
    const { secret, requestId } = await withPendingBrightness(80);
    const hb = await (
      await heartbeat(post(`${BASE}/heartbeat`, { appliedBrightnessRequestId: "an-older-request" }, secret))
    ).json();
    expect(hb.commands).toContainEqual({ type: "setBrightness", requestId, percent: 80 });
    const old = await withPendingBrightness(50, new Date(Date.now() - 6 * 60_000));
    const hb2 = await (await heartbeat(post(`${BASE}/heartbeat`, {}, old.secret))).json();
    expect(hb2.commands.some((c: { type: string }) => c.type === "setBrightness")).toBe(false);
  });

  it("rejects an out-of-range brightnessPercent", async () => {
    const { secret } = await registeredDevice();
    expect((await heartbeat(post(`${BASE}/heartbeat`, { brightnessPercent: 101 }, secret))).status).toBe(422);
  });
});

describe("remote reboot (heartbeat reboot)", () => {
  async function withPendingReboot(requestedAt = new Date()) {
    const ctx = await registeredDevice();
    const requestId = `rb-${randomUUID()}`;
    await prisma.device.update({ where: { id: ctx.device.id }, data: { rebootRequestId: requestId, rebootRequestedAt: requestedAt } });
    return { ...ctx, requestId };
  }

  it("hands out the reboot command until the unit, back up, echoes it", async () => {
    const { secret, device, requestId } = await withPendingReboot();
    const before = await prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    const hb = await (await heartbeat(post(`${BASE}/heartbeat`, {}, secret))).json();
    expect(hb.commands).toContainEqual({ type: "reboot", requestId });
    const back = await (await heartbeat(post(`${BASE}/heartbeat`, { appliedRebootRequestId: requestId }, secret))).json();
    expect(back.commands.some((c: { type: string }) => c.type === "reboot")).toBe(false);
    const after = await prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(after.rebootRequestId).toBeNull();
    expect(after.lastRemoteRebootAt).not.toBeNull();
    // A reboot never touches the device's credentials.
    expect(after.playerSecretHash).toBe(before.playerSecretHash);
    expect(after.registeredAt?.getTime()).toBe(before.registeredAt?.getTime());
  });

  it("an old echo (sent on every heartbeat) does not clear a newer request; expiry stops the command", async () => {
    const { secret, requestId } = await withPendingReboot();
    const hb = await (await heartbeat(post(`${BASE}/heartbeat`, { appliedRebootRequestId: "rb-earlier" }, secret))).json();
    expect(hb.commands).toContainEqual({ type: "reboot", requestId });
    const old = await withPendingReboot(new Date(Date.now() - 6 * 60_000));
    const hb2 = await (await heartbeat(post(`${BASE}/heartbeat`, {}, old.secret))).json();
    expect(hb2.commands.some((c: { type: string }) => c.type === "reboot")).toBe(false);
  });

  it("accepts fields it does not know yet (a newer player never breaks heartbeats)", async () => {
    const { secret } = await registeredDevice();
    const res = await heartbeat(post(`${BASE}/heartbeat`, { someFutureField: { x: 1 }, appliedSomethingRequestId: "y" }, secret));
    expect(res.status).toBe(200);
  });
});

describe("connection watchdog report (player v94+)", () => {
  it("stores connectivityRebootAt and keeps it when a later heartbeat omits it", async () => {
    const { secret, device } = await registeredDevice();
    await heartbeat(post(`${BASE}/heartbeat`, { connectivityRebootAt: "2026-10-30T12:40:00Z" }, secret));
    await heartbeat(post(`${BASE}/heartbeat`, {}, secret));
    const after = await prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(after.lastConnectivityRebootAt?.toISOString()).toBe("2026-10-30T12:40:00.000Z");
  });

  it("rejects a malformed connectivityRebootAt", async () => {
    const { secret } = await registeredDevice();
    expect((await heartbeat(post(`${BASE}/heartbeat`, { connectivityRebootAt: "tegnap" }, secret))).status).toBe(422);
  });
});

describe("updateManifestVersion (app updates via the heartbeat)", () => {
  it("carries a fingerprint of the update manifest that changes when the manifest does", async () => {
    const { mkdtempSync, writeFileSync, utimesSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const dir = mkdtempSync(path.join(tmpdir(), "player-updates-"));
    process.env.PLAYER_UPDATES_DIR = dir;
    const file = path.join(dir, "manifest.json");
    const { secret } = await registeredDevice();
    const version = async () => (await (await heartbeat(post(`${BASE}/heartbeat`, {}, secret))).json()).updateManifestVersion;

    try {
      writeFileSync(file, JSON.stringify({ versionCode: 96 }));
      utimesSync(file, new Date(), new Date(Date.now() - 60_000));
      const a = await version();
      writeFileSync(file, JSON.stringify({ versionCode: 97 }));
      utimesSync(file, new Date(), new Date());
      const b = await version();
      expect(a).toMatch(/^sha256:[0-9a-f]{16}$/);
      expect(b).not.toBe(a);
    } finally {
      delete process.env.PLAYER_UPDATES_DIR;
    }
  });

  it("leaves the field out when there is no manifest", async () => {
    process.env.PLAYER_UPDATES_DIR = "/nonexistent-player-updates";
    try {
      const { secret } = await registeredDevice();
      const hb = await (await heartbeat(post(`${BASE}/heartbeat`, {}, secret))).json();
      expect(hb.updateManifestVersion).toBeUndefined();
    } finally {
      delete process.env.PLAYER_UPDATES_DIR;
    }
  });
});

describe("remote log upload", () => {
  const gz = Buffer.from([0x1f, 0x8b, 8, 0, 1, 2, 3]);
  const upload = (secret: string, id: string | null, body: Buffer = gz) =>
    new Request(`${BASE}/log`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/gzip", ...(id ? { "X-Request-Id": id } : {}) },
      body: new Uint8Array(body),
    });

  it("delivers the command, stores the log once, and refuses anything unrequested", async () => {
    const { secret, device } = await registeredDevice();
    expect((await uploadLog(upload(secret, "req-1"))).status).toBe(409);

    await prisma.device.update({ where: { id: device.id }, data: { logRequestId: "req-1", logRequestedAt: new Date() } });
    const hb = await (await heartbeat(post(`${BASE}/heartbeat`, {}, secret))).json();
    expect(hb.commands).toContainEqual({ type: "uploadLog", requestId: "req-1" });

    expect((await uploadLog(upload(secret, null))).status).toBe(422);
    expect((await uploadLog(upload(secret, "req-1", Buffer.from("not gzip!")))).status).toBe(422);
    expect((await uploadLog(upload(secret, "req-1", Buffer.alloc(2 * 1024 * 1024 + 1, 0x1f)))).status).toBe(413);
    expect((await uploadLog(upload(secret, "req-1"))).status).toBe(200);
    expect(await readPlayerLog(device.id)).toEqual(gz);

    const after = await prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(after.logRequestId).toBeNull();
    expect(after.lastLogAt).not.toBeNull();
    const again = await (await heartbeat(post(`${BASE}/heartbeat`, {}, secret))).json();
    expect(again.commands).toEqual([]);
    expect((await uploadLog(upload(secret, "req-1"))).status).toBe(409);
  });
});
