/**
 * Backend fixes found while the new screens were being built, on an in-memory SQLite database:
 *  - two items cannot be given the same label code (a scan would bring up the wrong one)
 *  - an empty label code is stored as "no code"
 *  - adding a crew member who is already on the crew sends no second invitation
 *  - the list of past audits
 */
import { makeTestDb, setTestDb, getTestDb } from "@/lib/test-db";

jest.mock("@/lib/auth", () => ({
  auth: jest.fn().mockResolvedValue(null),
}));

import { auth } from "@/lib/auth";
import {
  addDeploymentToEventSection,
  createEquipment,
  createEvent,
  findLabelCodeOwner,
  getAuditSessions,
  startAuditSession,
  upsertUser,
} from "@/lib/db";
import * as emailModule from "@/lib/email";
import { NextRequest } from "next/server";
import { POST as createEquipmentRoute } from "@/app/api/equipment/route";
import { PUT as updateEquipmentRoute } from "@/app/api/equipment/[id]/route";
import { POST as sectionRoute } from "@/app/api/events/[id]/section/route";
import type { Role, User } from "@/lib/types";

const DAY = 24 * 60 * 60 * 1000;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

let userSeq = 0;
async function makeUser(name: string, role: Role = "verified") {
  userSeq++;
  return upsertUser({ name, email: `person${userSeq}@school.edu`, google_id: `gi_${userSeq}`, image: null, provider: "google", role });
}

function asUser(user: User, role: Role = user.role) {
  (auth as jest.Mock).mockResolvedValue({ user: { id: String(user.id), email: user.email, name: user.name, role } });
}

function jsonRequest(path: string, body: unknown, method = "POST") {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const item = (name: string, serial_number?: string) =>
  createEquipment({ name, tags: [], status: "Available", condition: "Working", location: "Shelf A", serial_number });

const db = () => getTestDb() as import("better-sqlite3").Database;
const params = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });

describe("integration fixes", () => {
  beforeEach(() => {
    setTestDb(makeTestDb());
    (auth as jest.Mock).mockResolvedValue(null);
  });
  afterEach(() => jest.restoreAllMocks());

  describe("label codes", () => {
    const body = (extra: Record<string, unknown>) => ({
      name: "Tripod", tags: ["Video"], condition: "Working", status: "Available", location: "Shelf A", ...extra,
    });

    test("a new item cannot take a code another item carries (any letter case, spaces ignored)", async () => {
      asUser(await makeUser("Ada", "admin"), "admin");
      const first = await item("Camera A", "CAM-01");

      const res = await createEquipmentRoute(jsonRequest("/api/equipment", body({ serial_number: "  cam-01 " })));
      expect(res.status).toBe(409);
      const json = await res.json();
      expect(json.error).toContain('already used by "Camera A"');
      expect(json.existing_id).toBe(first.id);
      expect(db().prepare("SELECT COUNT(*) AS n FROM equipment").get()).toEqual({ n: 1 });

      const ok = await createEquipmentRoute(jsonRequest("/api/equipment", body({ serial_number: "CAM-02" })));
      expect(ok.status).toBe(201);
    });

    test("an empty code is stored as no code, and any number of items may have none", async () => {
      asUser(await makeUser("Ada", "admin"), "admin");
      for (const serial_number of ["", "   ", undefined]) {
        const res = await createEquipmentRoute(jsonRequest("/api/equipment", body({ serial_number })));
        expect(res.status).toBe(201);
      }
      expect(db().prepare("SELECT COUNT(*) AS n FROM equipment WHERE serial_number IS NULL").get()).toEqual({ n: 3 });
      expect(await findLabelCodeOwner("")).toBeNull();
    });

    test("an item cannot be re-coded to a taken code, but saving it with its own code still works", async () => {
      asUser(await makeUser("Ada", "admin"), "admin");
      const a = await item("Camera A", "CAM-01");
      const b = await item("Camera B", "CAM-02");

      const clash = await updateEquipmentRoute(jsonRequest(`/api/equipment/${b.id}`, { serial_number: "cam-01" }, "PUT"), params(b.id));
      expect(clash.status).toBe(409);
      expect((await clash.json()).existing_id).toBe(a.id);

      const same = await updateEquipmentRoute(
        jsonRequest(`/api/equipment/${b.id}`, { serial_number: "CAM-02", description: "Spare body" }, "PUT"),
        params(b.id)
      );
      expect(same.status).toBe(200);
      const free = await updateEquipmentRoute(jsonRequest(`/api/equipment/${b.id}`, { serial_number: "CAM-03" }, "PUT"), params(b.id));
      expect(free.status).toBe(200);
      expect((await free.json()).serial_number).toBe("CAM-03");
    });

    test("items that already share a code (old data) can still be edited", async () => {
      asUser(await makeUser("Ada", "admin"), "admin");
      const a = await item("Light A", "LED-1");
      const b = await item("Light B", "LED-1"); // the data layer itself does not forbid it
      const res = await updateEquipmentRoute(
        jsonRequest(`/api/equipment/${b.id}`, { serial_number: "LED-1", location: "Shelf B" }, "PUT"),
        params(b.id)
      );
      expect(res.status).toBe(200);
      expect((await findLabelCodeOwner("led-1"))?.id).toBe(a.id);
      expect((await findLabelCodeOwner("led-1", a.id))?.id).toBe(b.id);
    });
  });

  describe("event crew", () => {
    test("adding someone already on the crew sends no second invitation and says so", async () => {
      const dev = await makeUser("Dev", "developer");
      const member = await makeUser("Mia");
      const event = await createEvent({ name: "Open House", start_time: iso(DAY), end_time: iso(2 * DAY), location: "Hall", created_by: dev.id });
      asUser(dev, "developer");
      const send = jest.spyOn(emailModule, "sendDeploymentInvitationEmail").mockResolvedValue({ success: true });
      const add = () =>
        sectionRoute(
          jsonRequest(`/api/events/${event.id}/section`, { action: "add_deployment", section: "photo", user_id: member.id }),
          params(event.id)
        );

      const first = await add();
      expect(first.status).toBe(200);
      expect((await first.json()).emailSent).toBe(true);
      expect(send).toHaveBeenCalledTimes(1);

      const again = await add();
      expect(again.status).toBe(200);
      const json = await again.json();
      expect(json.alreadyDeployed).toBe(true);
      expect(json.emailSent).toBeUndefined();
      expect(send).toHaveBeenCalledTimes(1);
      expect(db().prepare("SELECT COUNT(*) AS n FROM event_deployments").get()).toEqual({ n: 1 });
    });

    test("adding someone twice leaves their rehearsal flag as it was", async () => {
      const dev = await makeUser("Dev", "developer");
      const member = await makeUser("Mia");
      const event = await createEvent({ name: "Concert", start_time: iso(DAY), end_time: iso(2 * DAY), location: "Hall", created_by: dev.id });
      await addDeploymentToEventSection(event.id, member.id, "av", true, dev.id);
      await addDeploymentToEventSection(event.id, member.id, "av", false, dev.id);
      expect(db().prepare("SELECT attending_rehearsal AS r FROM event_deployments").get()).toEqual({ r: 1 });
    });
  });

  test("past audits are listed newest first, with who started them", async () => {
    const admin = await makeUser("Ada", "admin");
    await item("Camera A", "CAM-01");
    expect(await getAuditSessions()).toEqual([]);
    const first = await startAuditSession({ name: "March count", started_by: admin.id });
    const second = await startAuditSession({ name: "April count", started_by: admin.id, replaceExisting: true });
    const list = await getAuditSessions();
    expect(list.map((a) => a.name)).toEqual(["April count", "March count"]);
    expect(list[0].started_by_name).toBe("Ada");
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect((await getAuditSessions(1)).length).toBe(1);
  });
});
