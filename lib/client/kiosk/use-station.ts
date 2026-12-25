"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  batchDescription,
  batchDoneText,
  buildReceipt,
  checkMemberScan,
  decideItemScan,
  describeSync,
  failureText,
  initialStation,
  isMidFlow,
  nextBarcodeSuggestion,
  scanTarget,
  stationReducer,
  type Notice,
  type StationEvent,
  type StationMode,
  type StationState,
} from "@/lib/client/kiosk/station";
import { useOfflineSync, type OfflineSync } from "@/lib/client/kiosk/use-offline-sync";
import { playSound } from "@/lib/client/scan/sounds";
import {
  applyOptimisticCardRegistration,
  applyOptimisticCheckout,
  applyOptimisticReturn,
  enqueueOfflineAction,
  getCachedCards,
  getCachedMemberData,
  getOfflineQueue,
  isOnline,
  sendLiveRequest,
  setCachedCards,
  setCachedEquipment,
  setCachedMemberData,
} from "@/lib/offlineSync";
import type { Checkout, Equipment, NFCCard, NFCMemberData } from "@/lib/types";

/** Thrown by `registerCard` when the server refused, carrying the server's own words. */
export class RegistrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RegistrationError";
  }
}

export interface RegisterInput {
  nfcValue: string;
  memberName: string;
  notes?: string;
  /** Account to link the barcode to. Members may only pass their own id; the server checks. */
  linkUserId?: number;
}

export interface Station {
  state: StationState;
  equipment: Equipment[];
  cards: NFCCard[];
  /** A request is in flight: buttons that would start another one are disabled. */
  busy: boolean;
  sync: OfflineSync;
  /** A scanner burst or a camera read: goes to whatever the current screen is waiting for. */
  handleScan: (code: string) => void;
  /** True while a dialog needs an answer first: scanner keys are then left completely alone. */
  scansPaused: () => boolean;
  scanMember: (code: string) => Promise<void>;
  chooseMode: (mode: StationMode) => void;
  scanItem: (code: string, picked?: Equipment) => void;
  removeItem: (id: number) => void;
  review: () => void;
  back: () => void;
  confirm: () => Promise<void>;
  undo: () => Promise<void>;
  continueWithMember: () => void;
  nextPerson: () => void;
  startRegistration: () => void;
  cancelRegistration: () => void;
  registerCard: (input: RegisterInput) => Promise<boolean>;
  returnCollision: () => Promise<void>;
  dismissCollision: () => void;
  dismissNotice: () => void;
  dismissScanNotice: () => void;
}

/**
 * Everything the check-out station does, behind one hook: looking up the member, building
 * the list, sending the batch (or saving it when the network is gone), registering a new
 * barcode and replaying saved actions. Screens only render `state` and call these functions.
 *
 * Rules carried over from the old station:
 * - only a real network failure saves an action for later; a server answer (even a 500) is
 *   shown and never queued;
 * - saved actions are delivered before a new live one, so the server sees them in order;
 * - while saved actions are replayed nothing else can happen.
 */
export function useStation(options: {
  initialEquipment: Equipment[];
  initialCards: NFCCard[];
  /** Signed-in account the offline queue belongs to (same id the old station used). */
  offlineUserId: string;
}): Station {
  const { initialEquipment, initialCards, offlineUserId } = options;

  // State lives in refs as well, so handlers that run back to back (two scans in one tick,
  // an answer arriving mid-scan) always see the latest value, not the last render's.
  const [state, setState] = useState<StationState>(initialStation);
  const stateRef = useRef<StationState>(initialStation);
  const dispatch = useCallback((event: StationEvent) => {
    const next = stationReducer(stateRef.current, event);
    stateRef.current = next;
    setState(next);
  }, []);

  const [equipment, setEquipmentState] = useState<Equipment[]>(initialEquipment);
  const equipmentRef = useRef<Equipment[]>(initialEquipment);
  const setEquipment = useCallback((list: Equipment[]) => {
    equipmentRef.current = list;
    setEquipmentState(list);
  }, []);

  const [cards, setCardsState] = useState<NFCCard[]>(initialCards);
  const cardsRef = useRef<NFCCard[]>(initialCards);
  const setCards = useCallback((list: NFCCard[]) => {
    cardsRef.current = list;
    setCardsState(list);
  }, []);

  const [busy, setBusyState] = useState(false);
  const busyRef = useRef(false);
  const setBusy = useCallback((value: boolean) => {
    busyRef.current = value;
    setBusyState(value);
  }, []);

  /** Good news is a toast; anything the operator must not miss also stays on screen. */
  const announce = useCallback(
    (notice: Notice) => {
      if (notice.tone === "success") {
        toast.success(notice.text);
        return;
      }
      dispatch({ type: "notice", notice });
      if (notice.tone === "error") toast.error(notice.text);
      else if (notice.tone === "warning") toast.warning(notice.text);
    },
    [dispatch]
  );

  // Keep a copy of the catalogue and the barcodes on this device for offline use.
  useEffect(() => {
    if (initialEquipment.length > 0) setCachedEquipment(initialEquipment);
    if (initialCards.length > 0) setCachedCards(initialCards);
  }, [initialEquipment, initialCards]);

  const refreshMember = useCallback(
    async (nfcValue: string) => {
      try {
        const res = await fetch(`/api/nfc?nfc_value=${encodeURIComponent(nfcValue)}`);
        if (!res.ok) return;
        const data = (await res.json()) as { found?: boolean } & Partial<NFCMemberData>;
        if (!data.found || !data.card) return;
        const member: NFCMemberData = {
          card: data.card,
          activeCheckouts: data.activeCheckouts ?? [],
          history: data.history ?? [],
        };
        setCachedMemberData(nfcValue, member);
        dispatch({ type: "member_refreshed", member });
      } catch (error) {
        console.error("Could not refresh the member:", error);
      }
    },
    [dispatch]
  );

  const refreshEquipment = useCallback(async () => {
    try {
      const res = await fetch("/api/equipment");
      if (!res.ok) return;
      const data: unknown = await res.json();
      if (!Array.isArray(data)) return;
      setEquipment(data as Equipment[]);
      setCachedEquipment(data as Equipment[]);
    } catch (error) {
      console.error("Could not refresh the equipment list:", error);
    }
  }, [setEquipment]);

  const refreshCards = useCallback(async () => {
    try {
      const res = await fetch("/api/nfc/cards");
      if (!res.ok) return;
      const data: unknown = await res.json();
      if (!Array.isArray(data)) return;
      setCards(data as NFCCard[]);
      setCachedCards(data as NFCCard[]);
    } catch (error) {
      console.error("Could not refresh the member barcodes:", error);
    }
  }, [setCards]);

  const sync = useOfflineSync({
    userId: offlineUserId,
    isBusy: () => busyRef.current,
    isMidFlow: () => isMidFlow(stateRef.current),
    onResult: (result, trigger) => {
      const outcome = describeSync(result, trigger);
      if (outcome.refresh) {
        // The server is the truth now. Reload after the lock is released, never inside it.
        void refreshEquipment();
        void refreshCards();
        const member = stateRef.current.member;
        if (member) void refreshMember(member.card.nfc_value);
      }
      if (outcome.sound) playSound(outcome.sound);
      if (outcome.notice) announce(outcome.notice);
    },
    onWentOffline: () =>
      announce({
        tone: "warning",
        text: "The connection dropped. You can keep going: everything is saved on this device and sent when the connection is back.",
      }),
  });
  const { isSyncing, runSync, refreshQueue } = sync;

  // -------------------------------------------------------------------------
  // 1. Whose barcode is it?
  // -------------------------------------------------------------------------

  const scanMember = useCallback(
    async (rawCode: string) => {
      if (isSyncing() || busyRef.current) return;
      const check = checkMemberScan(rawCode, equipmentRef.current, cardsRef.current);
      if (check.kind === "empty") return;
      if (check.kind === "equipment") {
        playSound("warning");
        dispatch({ type: "notice", notice: check.notice });
        return;
      }
      const code = check.code;
      setBusy(true);
      playSound("scan");

      // Offline: recognise the barcode from what this device has seen before.
      const recogniseFromCache = () => {
        let member = getCachedMemberData(code);
        if (!member) {
          const card = getCachedCards().find((c) => c.nfc_value.toLowerCase() === code.toLowerCase());
          if (card) {
            member = { card, activeCheckouts: [], history: [] };
            setCachedMemberData(code, member);
          }
        }
        if (member) {
          playSound("success");
          dispatch({
            type: "member_recognized",
            member,
            notice: {
              tone: "info",
              text: `Offline: ${member.card.member_name} was recognised from this device's saved data. What they have out may not be up to date.`,
            },
          });
          return;
        }
        playSound("error");
        dispatch({
          type: "barcode_unknown",
          code,
          notice: { tone: "warning", text: `Offline: barcode "${code}" is not known on this device. Register it to continue.` },
        });
      };

      try {
        const result = await sendLiveRequest(`/api/nfc?nfc_value=${encodeURIComponent(code)}`);
        if (result.kind === "offline") {
          // Only a real network failure falls back to the saved copy.
          recogniseFromCache();
          return;
        }
        if (result.kind === "error") {
          playSound("error");
          announce({ tone: "error", text: `Could not look up barcode "${code}": ${result.message}` });
          return;
        }
        const data = result.data as { found?: boolean } & Partial<NFCMemberData>;
        if (data.found && data.card) {
          const member: NFCMemberData = {
            card: data.card,
            activeCheckouts: data.activeCheckouts ?? [],
            history: data.history ?? [],
          };
          setCachedMemberData(code, member);
          playSound("success");
          dispatch({ type: "member_recognized", member, notice: null });
        } else {
          playSound("error");
          dispatch({
            type: "barcode_unknown",
            code,
            notice: { tone: "warning", text: `Barcode "${code}" is not registered yet. Register it to continue.` },
          });
        }
      } finally {
        setBusy(false);
      }
    },
    [announce, dispatch, isSyncing, setBusy]
  );

  // -------------------------------------------------------------------------
  // 2. Build the list
  // -------------------------------------------------------------------------

  const chooseMode = useCallback(
    (mode: StationMode) => {
      if (isSyncing()) return;
      playSound("scan");
      dispatch({ type: "mode_chosen", mode });
    },
    [dispatch, isSyncing]
  );

  const scanItem = useCallback(
    (code: string, picked?: Equipment) => {
      if (isSyncing()) return;
      const { member, mode, staged } = stateRef.current;
      if (!member || !mode) return;
      const outcome = decideItemScan(code, picked, { equipment: equipmentRef.current, member, mode, staged });
      if (outcome.kind === "ignored") return;
      playSound(outcome.sound);
      dispatch({ type: "item_scanned", outcome });
    },
    [dispatch, isSyncing]
  );

  const removeItem = useCallback(
    (id: number) => {
      if (isSyncing()) return;
      playSound("scan");
      dispatch({ type: "item_removed", id });
    },
    [dispatch, isSyncing]
  );

  const review = useCallback(() => {
    if (!isSyncing()) dispatch({ type: "review" });
  }, [dispatch, isSyncing]);

  const back = useCallback(() => {
    if (!isSyncing() && !busyRef.current) dispatch({ type: "back" });
  }, [dispatch, isSyncing]);

  // -------------------------------------------------------------------------
  // 3. Send it (or save it for later)
  // -------------------------------------------------------------------------

  const sendBatch = useCallback(
    async (mode: StationMode, items: Equipment[], reversal: boolean) => {
      if (isSyncing() || busyRef.current) return;
      const member = stateRef.current.member;
      if (!member || items.length === 0) return;
      setBusy(true);

      const equipmentIds = items.map((e) => e.id);
      const nfcValue = member.card.nfc_value;
      const memberName = member.card.member_name;
      const doneText = batchDoneText(mode, items.length, memberName);

      // Network gone: queue the action and show the result it will have once it syncs.
      const saveForLater = (occurredAt?: number) => {
        const current = stateRef.current.member ?? member;
        enqueueOfflineAction({
          type: mode,
          payload: { nfc_value: nfcValue, equipment_ids: equipmentIds },
          description: batchDescription(mode, items.length, memberName),
          nfcValue,
          memberName,
          equipmentNames: items.map((e) => e.name),
          occurredAt,
        });
        const { updatedEquipment, updatedCardData } =
          mode === "checkout"
            ? applyOptimisticCheckout(equipmentRef.current, current, equipmentIds)
            : applyOptimisticReturn(equipmentRef.current, current, equipmentIds);
        setEquipment(updatedEquipment);
        refreshQueue();
        playSound(mode === "checkout" ? "success" : "return");
        dispatch({
          type: "batch_done",
          receipt: buildReceipt({ mode, member: current, items, queued: true, reversal }),
          member: updatedCardData,
        });
        toast.success(`${doneText}. Saved on this device until the connection is back.`);
      };

      try {
        // Already offline: do not wait for the request to time out.
        if (!isOnline()) {
          saveForLater();
          return;
        }
        // Earlier saved actions go first, so the server sees everything in order.
        if (getOfflineQueue().length > 0) await runSync("before-action");

        const startedAt = Date.now();
        const result = await sendLiveRequest(mode === "checkout" ? "/api/nfc/checkout" : "/api/nfc/return", {
          body: { nfc_value: nfcValue, equipment_ids: equipmentIds },
        });
        if (result.kind === "offline") {
          // Cut off mid-request: keep it, stamped with the time it was attempted.
          saveForLater(startedAt);
          return;
        }
        if (result.kind === "error") {
          // The server answered: show what it said, never queue it. A batch is all or nothing.
          playSound("error");
          const text = failureText(
            mode === "checkout" ? "Nothing was checked out" : "Nothing was returned",
            result.message,
            result.status
          );
          dispatch({ type: "batch_failed", notice: { tone: "error", text } });
          toast.error(text);
          // Someone else may have taken an item meanwhile: show the current state.
          void refreshEquipment();
          return;
        }

        playSound(mode === "checkout" ? "success" : "return");
        const checkouts = (result.data as { checkouts?: Checkout[] }).checkouts ?? null;
        dispatch({
          type: "batch_done",
          receipt: buildReceipt({ mode, member, items, checkouts, queued: false, reversal }),
          member: null,
        });
        toast.success(`${doneText}.`);
        await refreshMember(nfcValue);
        await refreshEquipment();
      } finally {
        setBusy(false);
      }
    },
    [dispatch, isSyncing, refreshEquipment, refreshMember, refreshQueue, runSync, setBusy, setEquipment]
  );

  const confirm = useCallback(async () => {
    const { mode, staged } = stateRef.current;
    if (!mode) return;
    await sendBatch(mode, staged, false);
  }, [sendBatch]);

  /** Reverses the batch on the receipt: a check-out is returned, a return is checked out again. */
  const undo = useCallback(async () => {
    const receipt = stateRef.current.receipt;
    if (!receipt || receipt.reversal) return;
    const ids = new Set(receipt.items.map((i) => i.id));
    const items = equipmentRef.current.filter((e) => ids.has(e.id));
    await sendBatch(receipt.mode === "checkout" ? "return" : "checkout", items, true);
  }, [sendBatch]);

  const continueWithMember = useCallback(() => {
    if (!isSyncing() && !busyRef.current) dispatch({ type: "continue_member" });
  }, [dispatch, isSyncing]);

  const nextPerson = useCallback(() => {
    if (isSyncing() || busyRef.current) return;
    playSound("scan");
    dispatch({ type: "next_person" });
  }, [dispatch, isSyncing]);

  // -------------------------------------------------------------------------
  // A new barcode
  // -------------------------------------------------------------------------

  const startRegistration = useCallback(() => {
    if (isSyncing()) return;
    dispatch({ type: "barcode_unknown", code: nextBarcodeSuggestion(cardsRef.current), notice: null });
  }, [dispatch, isSyncing]);

  const cancelRegistration = useCallback(() => {
    if (!isSyncing() && !busyRef.current) dispatch({ type: "register_closed" });
  }, [dispatch, isSyncing]);

  const registerCard = useCallback(
    async (input: RegisterInput): Promise<boolean> => {
      if (isSyncing() || busyRef.current) return false;
      const nfcValue = input.nfcValue.trim();
      const memberName = input.memberName.trim();
      const notes = input.notes?.trim() || undefined;
      if (!nfcValue || !memberName) return false;
      setBusy(true);

      const payload = {
        nfc_value: nfcValue,
        member_name: memberName,
        notes,
        ...(input.linkUserId !== undefined ? { user_id: input.linkUserId } : {}),
      };

      const registerLocally = (occurredAt?: number) => {
        const card: NFCCard = {
          id: Date.now(),
          nfc_value: nfcValue,
          member_name: memberName,
          notes: notes ?? null,
          user_id: input.linkUserId ?? null,
          created_at: new Date().toISOString(),
        };
        enqueueOfflineAction({
          type: "register_card",
          payload,
          description: `Register barcode ${nfcValue} for ${memberName}`,
          nfcValue,
          memberName,
          occurredAt,
        });
        setCards(applyOptimisticCardRegistration(cardsRef.current, card));
        refreshQueue();
        toast.success(`Barcode saved for ${memberName} on this device. It is registered when the connection is back.`);
      };

      let registered = false;
      try {
        if (!isOnline()) {
          registerLocally();
          registered = true;
        } else {
          const startedAt = Date.now();
          const result = await sendLiveRequest("/api/nfc/card", { body: payload });
          if (result.kind === "offline") {
            registerLocally(startedAt);
            registered = true;
          } else if (result.kind === "error") {
            playSound("error");
            toast.error(failureText("The barcode was not registered", result.message, result.status));
            // The dialog stays open with the server's words in it.
            throw new RegistrationError(failureText("The barcode was not registered", result.message, result.status));
          } else {
            toast.success(`Barcode ${nfcValue} registered for ${memberName}.`);
            await refreshCards();
            registered = true;
          }
        }
      } finally {
        setBusy(false);
      }
      if (registered) {
        playSound("success");
        dispatch({ type: "register_closed" });
        dispatch({ type: "notice", notice: null });
        await scanMember(nfcValue);
      }
      return registered;
    },
    [dispatch, isSyncing, refreshCards, refreshQueue, scanMember, setBusy, setCards]
  );

  // -------------------------------------------------------------------------
  // "Already checked out to this member": return it instead?
  // -------------------------------------------------------------------------

  const dismissCollision = useCallback(() => {
    if (isSyncing()) return;
    const collision = stateRef.current.collision;
    dispatch({
      type: "collision_closed",
      notice: collision ? { tone: "info", text: `Left "${collision.equipment.name}" as it is.` } : null,
    });
  }, [dispatch, isSyncing]);

  const returnCollision = useCallback(async () => {
    if (isSyncing() || busyRef.current) return;
    const { collision, member } = stateRef.current;
    if (!collision || !member) return;
    const item = collision.equipment;
    const nfcValue = member.card.nfc_value;
    const memberName = member.card.member_name;
    dispatch({ type: "collision_closed", notice: null });
    setBusy(true);

    const saveForLater = (occurredAt?: number) => {
      const current = stateRef.current.member ?? member;
      enqueueOfflineAction({
        type: "return",
        payload: { equipment_id: item.id, nfc_value: nfcValue },
        description: `Return "${item.name}" from ${memberName}`,
        nfcValue,
        memberName,
        equipmentNames: [item.name],
        occurredAt,
      });
      const { updatedEquipment, updatedCardData } = applyOptimisticReturn(equipmentRef.current, current, [item.id]);
      setEquipment(updatedEquipment);
      dispatch({ type: "member_refreshed", member: updatedCardData });
      refreshQueue();
      playSound("return");
      const text = `Returned "${item.name}". Saved on this device until the connection is back.`;
      dispatch({ type: "scan_notice", notice: { tone: "success", text } });
      toast.success(text);
    };

    try {
      if (!isOnline()) {
        saveForLater();
        return;
      }
      if (getOfflineQueue().length > 0) await runSync("before-action");

      const startedAt = Date.now();
      const result = await sendLiveRequest("/api/nfc/return", { body: { equipment_id: item.id, nfc_value: nfcValue } });
      if (result.kind === "offline") {
        saveForLater(startedAt);
        return;
      }
      if (result.kind === "error") {
        playSound("error");
        const text = failureText(`"${item.name}" was not returned`, result.message, result.status);
        dispatch({ type: "scan_notice", notice: { tone: "error", text } });
        toast.error(text);
        return;
      }
      playSound("return");
      const text = `Returned "${item.name}".`;
      dispatch({ type: "scan_notice", notice: { tone: "success", text } });
      toast.success(text);
      await refreshMember(nfcValue);
      await refreshEquipment();
    } finally {
      setBusy(false);
    }
  }, [dispatch, isSyncing, refreshEquipment, refreshMember, refreshQueue, runSync, setBusy, setEquipment]);

  // -------------------------------------------------------------------------
  // Scanner input
  // -------------------------------------------------------------------------

  const rejectedOpen = sync.rejected.length > 0;
  const rejectedOpenRef = useRef(rejectedOpen);
  useEffect(() => {
    rejectedOpenRef.current = rejectedOpen;
  });

  const scansPaused = useCallback(() => {
    const { unregistered, collision } = stateRef.current;
    return isSyncing() || rejectedOpenRef.current || unregistered !== null || collision !== null;
  }, [isSyncing]);

  const handleScan = useCallback(
    (code: string) => {
      if (scansPaused()) return;
      const target = scanTarget(stateRef.current);
      if (target === "member") void scanMember(code);
      else if (target === "item") scanItem(code);
      else if (stateRef.current.step === "member") {
        // Scanned an item before saying what to do with it.
        playSound("warning");
        dispatch({ type: "notice", notice: { tone: "info", text: "Choose Check out or Return first, then scan the items." } });
      } else if (stateRef.current.step === "done") {
        playSound("warning");
        dispatch({ type: "notice", notice: { tone: "info", text: "Choose Next person to start again, or keep going with this member." } });
      }
    },
    [dispatch, scanItem, scanMember, scansPaused]
  );

  const dismissNotice = useCallback(() => dispatch({ type: "notice", notice: null }), [dispatch]);
  const dismissScanNotice = useCallback(() => dispatch({ type: "scan_notice", notice: null }), [dispatch]);

  return {
    state,
    equipment,
    cards,
    busy,
    sync,
    handleScan,
    scansPaused,
    scanMember,
    chooseMode,
    scanItem,
    removeItem,
    review,
    back,
    confirm,
    undo,
    continueWithMember,
    nextPerson,
    startRegistration,
    cancelRegistration,
    registerCard,
    returnCollision,
    dismissCollision,
    dismissNotice,
    dismissScanNotice,
  };
}
