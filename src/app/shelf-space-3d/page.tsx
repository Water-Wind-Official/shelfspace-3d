// Jeremy Luescher 12/01/2026
//
// ShelfSpace 3D main page.
// Ties the app together: loads rooms, shelves, and items from the API,
// keeps them in one shared state object, and passes them to the 3D scene,
// the room/shelf sidebar, the item list, and the item form.
//
// Changes are optimistic: the screen updates right away, then the change
// is saved to the server in the background. Saves go through a queue so
// they reach the server in order. If a save fails, the page shows the
// error and reloads from the database.
//
// "use client" makes this a Client Component. It uses state, effects,
// and browser APIs, so it must run in the browser.
"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import ItemForm from "@/components/shelf-space/ItemForm";
import { createExampleData } from "@/lib/shelfspace-data";
import type { Item, ItemDetails, OrganizerData, Shelf } from "@/lib/shelfspace-types";
import "./organizer.css";


// Three.js needs the browser. The rest of the page can load while it starts.
const Scene = dynamic(() => import("@/components/shelf-space/Scene"), {
    ssr: false,
    loading: () => <p className="ss-scene-message" role="status">Opening the 3D view...</p>,
});

// Starting value before the API responds: nothing loaded yet.
const emptyData: OrganizerData = { rooms: [], shelves: [], items: [] };


/**
 * Main page component. Holds all organizer state and the handlers
 * that change it; child components only display data and report events.
 */
export default function ShelfSpace3D() {

    // This is the shared collection. The scene and forms both read from it.
    const [data, setData] = useState<OrganizerData>(emptyData);
    const [loaded, setLoaded] = useState(false);
    // Current selection: which room and shelf are shown, and which item
    // (if any) is open in the editor.
    const [roomId, setRoomId] = useState("");
    const [shelfId, setShelfId] = useState("");
    const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

    // Controlled inputs for the new-room and new-shelf forms and the search box.
    const [roomName, setRoomName] = useState("");
    const [shelfName, setShelfName] = useState("");
    const [levels, setLevels] = useState(3);
    const [slots, setSlots] = useState(5);
    const [search, setSearch] = useState("");
    // Counters used in `key` props. Bumping one forces that component to
    // remount and start fresh:
    //   viewNumber - resets the 3D camera ("Reset view" button)
    //   formNumber - clears the item form after a new item is added
    const [viewNumber, setViewNumber] = useState(0);
    const [formNumber, setFormNumber] = useState(0);

    // Messages shown at the top of the page:
    //   error        - problem with the user's last action
    //   storageError - problem loading or reloading data
    //   notice       - success message
    const [error, setError] = useState("");
    const [storageError, setStorageError] = useState("");
    const [notice, setNotice] = useState("");


    // ---- Initial load ---------------------------------------------------
    // Fetch everything once when the page opens, then select the first room
    // and that room's first shelf.
    useEffect(() => {
        // `ignore` stops a late response from setting state after the component
        // unmounts (or after React Strict Mode's extra effect run in development).
        let ignore = false;

        async function loadData() {
            try {
                // no-store: always get fresh data, never a cached copy.
                const response = await fetch("/api/organizer", {
                    cache: "no-store",
                });

                if (!response.ok) {
                    throw new Error(`Failed to load organizer: ${response.status}`);
                }

                const organizer: OrganizerData = await response.json();

                if (ignore) return;

                // `?.` and `??` fall back to "" when there are no rooms or shelves yet.
                const firstRoomId = organizer.rooms[0]?.id ?? "";
                const firstShelfId =
                    organizer.shelves.find(
                        (shelf) => shelf.roomId === firstRoomId
                    )?.id ?? "";

                setData(organizer);
                setRoomId(firstRoomId);
                setShelfId(firstShelfId);
            } catch (error) {
                if (ignore) return;

                console.error("Failed to load organizer:", error);
                setStorageError(
                    "Organizer data couldn't be loaded. Please try again."
                );
            } finally {
                // Runs on success or failure, so the loading message always goes away.
                if (!ignore) setLoaded(true);
            }
        }

        // `void` marks the promise as intentionally not awaited.
        void loadData();

        // Cleanup: runs on unmount and tells the pending load to discard its result.
        return () => {
            ignore = true;
        };
    }, []);


    /**
     * Applies a change on screen: replaces the shared data, clears the last
     * error, and shows a success message. Every add, edit, and remove goes
     * through here so the UI updates instantly. Saving to the database is
     * done separately by the server sync functions below.
     */
    function updateData(nextData: OrganizerData, message: string) {
        setData(nextData);
        setError("");
        setNotice(message);
    }


    // ---- Derived values -------------------------------------------------
    // Recomputed on every render from `data` and the selection, so they can
    // never go out of sync with it:
    //   room         - the selected room
    //   roomShelves  - shelves in that room
    //   roomItems    - items on any of those shelves
    //   shelf        - the selected shelf (only if it's in this room)
    //   selectedItem - the item open in the editor, or null
    const room = data.rooms.find((entry) => entry.id === roomId);
    const roomShelves = data.shelves.filter((shelf) => shelf.roomId === roomId);
    const roomItems = data.items.filter((item) => roomShelves.some((shelf) => shelf.id === item.shelfId));
    const shelf = roomShelves.find((entry) => entry.id === shelfId);
    const selectedItem = data.items.find((item) => item.id === selectedItemId) ?? null;

    // Room names in the dropdown make it possible to move items between rooms.
    const formShelves = data.shelves.map((entry) => ({
        ...entry,
        name: `${data.rooms.find((entryRoom) => entryRoom.id === entry.roomId)?.name} / ${entry.name}`,
    }));


    // ---- Selection ------------------------------------------------------
    // Switching rooms selects that room's first shelf and closes the editor.
    function selectRoom(id: string) {
        setRoomId(id);
        setShelfId(data.shelves.find((entry) => entry.roomId === id)?.id ?? "");
        setSelectedItemId(null);
        setError("");
    }

    // Selecting a shelf closes the item editor.
    function selectShelf(id: string) {
        setShelfId(id);
        setSelectedItemId(null);
    }

    // Selecting an item (from the list or the 3D view) also jumps to its
    // room and shelf, so the scene shows where it is.
    function selectItem(id: string | null) {
        setSelectedItemId(id);
        const item = data.items.find((entry) => entry.id === id);
        const itemShelf = data.shelves.find((entry) => entry.id === item?.shelfId);
        if (itemShelf) {
            setRoomId(itemShelf.roomId);
            setShelfId(itemShelf.id);
        }
    }

    // ---- Server sync ----------------------------------------------------
    // Saves run in the background so the UI never waits, but they go into a
    // queue and reach the server one at a time, in the order the user made
    // them. Without the queue, a new shelf could arrive before its room (or
    // an edit before the item it changes) and be rejected.
    //
    // useRef keeps the same queue across renders without causing re-renders.
    const saveQueue = useRef<Promise<void>>(Promise.resolve());

    /** Adds a task to the end of the save queue. */
    function enqueueSave(task: () => Promise<unknown>) {
        // Each task starts when the one before it finishes. Tasks handle their
        // own failures, so the queue keeps going after one fails; the second
        // handler only catches unexpected bugs.
        saveQueue.current = saveQueue.current
            .then(task)
            .then(
                () => undefined,
                (error) => console.error("Save task failed:", error)
            );
    }

    /**
     * Reads the { error } message from a failed API response. Returns the
     * fallback if the body isn't JSON or has no usable error text.
     */
    async function readErrorMessage(response: Response, fallback: string) {
        // `.catch(() => null)` covers a response with no JSON body.
        const body: unknown = await response.json().catch(() => null);

        // Narrow `unknown` to an object with a non-blank string `error`
        // property before trusting it.
        if (
            typeof body === "object" &&
            body !== null &&
            "error" in body &&
            typeof body.error === "string" &&
            body.error.trim()
        ) {
            return body.error;
        }

        return fallback;
    }

    // Shared failure handler: shows the error, then reloads everything from
    // the API so the screen matches what the database actually holds. This
    // undoes the optimistic change that failed to save.
    async function showErrorAndReload(message: string) {
        setError(message);

        try {
            const response = await fetch("/api/organizer", {
                cache: "no-store",
            });

            if (!response.ok) {
                throw new Error(`Failed to reload organizer: ${response.status}`);
            }

            const refreshed: OrganizerData = await response.json();
            setData(refreshed);
            // The screen now matches the database, so clear any old load error.
            setStorageError("");
        } catch (error) {
            console.error("Failed to reload organizer:", error);
            setStorageError(
                "Couldn't reload the collection. Refresh the page to check what was saved."
            );
        }
    }

    /**
     * Sends one request to the API. Returns true on success; the screen is
     * already up to date. On failure (an error response or no connection),
     * shows the server's message or the fallback, reloads from the database,
     * and returns false.
     */
    async function sendToServer(
        url: string,
        init: RequestInit,
        fallback: string
    ): Promise<boolean> {
        let message = fallback;

        try {
            const response = await fetch(url, init);
            if (response.ok) return true;
            message = await readErrorMessage(response, fallback);
        } catch (error) {
            // Network failure (fetch threw): keep the fallback message.
            console.error(`${init.method ?? "GET"} ${url} failed:`, error);
        }

        await showErrorAndReload(message);
        return false;
    }

    // Request helpers. encodeURIComponent keeps special characters in an ID
    // from breaking the URL.
    function postJson(url: string, body: unknown, fallback: string) {
        return sendToServer(
            url,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            },
            fallback
        );
    }

    function deleteById(collection: string, id: string, fallback: string) {
        return sendToServer(
            `/api/${collection}/${encodeURIComponent(id)}`,
            { method: "DELETE" },
            fallback
        );
    }

    // Queued operations, one per kind of change. Each returns right away;
    // the request runs when its turn in the queue comes.
    function saveRoomToServer(room: OrganizerData["rooms"][number]) {
        enqueueSave(() => postJson("/api/rooms", room, "The room couldn't be saved."));
    }

    function saveShelfToServer(shelf: Shelf) {
        enqueueSave(() => postJson("/api/shelves", shelf, "The shelf couldn't be saved."));
    }

    function saveItemToServer(item: Item) {
        enqueueSave(() => postJson("/api/items", item, "The item couldn't be saved."));
    }

    // PUT replaces the item's fields at /api/items/[id].
    function updateItemOnServer(item: Item) {
        enqueueSave(() =>
            sendToServer(
                `/api/items/${encodeURIComponent(item.id)}`,
                {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(item),
                },
                "The item couldn't be saved."
            )
        );
    }

    function deleteItemFromServer(id: string) {
        enqueueSave(() => deleteById("items", id, "The item couldn't be removed."));
    }

    function deleteShelfFromServer(id: string) {
        enqueueSave(() => deleteById("shelves", id, "The shelf couldn't be removed."));
    }

    function deleteRoomFromServer(id: string) {
        enqueueSave(() => deleteById("rooms", id, "The room couldn't be removed."));
    }

    // Saves the example as one queued task: rooms first, then shelves, then
    // items, so every parent exists before its children. Stops at the first
    // failure, since later saves would fail too (the failure already
    // reloaded the screen).
    function saveExampleToServer(example: OrganizerData) {
        const fallback = "The example collection couldn't be saved.";

        enqueueSave(async () => {
            for (const room of example.rooms) {
                if (!(await postJson("/api/rooms", room, fallback))) return;
            }
            for (const shelf of example.shelves) {
                if (!(await postJson("/api/shelves", shelf, fallback))) return;
            }
            for (const item of example.items) {
                if (!(await postJson("/api/items", item, fallback))) return;
            }
        });
    }

    // ---- Form handlers --------------------------------------------------
    // Create a room: validate, update the screen, save in the background,
    // then select the new room.
    function addRoom(event: FormEvent<HTMLFormElement>) {
        // Stop the browser's default form submit (which would reload the page).
        event.preventDefault();
        const name = roomName.trim();
        if (!name) return setError("Give the room a name. Spaces alone don't count.");
        // Same duplicate-name rule as the server, checked here first (ignoring
        // case) so the user gets feedback without a round trip.
        if (data.rooms.some((entry) => entry.name.toLowerCase() === name.toLowerCase())) {
            return setError("That room name is already in use.");
        }

        // The ID is made here so the room can be used right away, before the
        // server responds.
        const newRoom = { id: crypto.randomUUID(), name };
        updateData({ ...data, rooms: [...data.rooms, newRoom] }, `Created ${name}. Add a shelf next.`);
        // Queued in the background: the UI doesn't wait. Failures are handled inside.
        saveRoomToServer(newRoom);
        setRoomId(newRoom.id);
        setShelfId("");
        setSelectedItemId(null);
        setRoomName("");
    }


    // Create a shelf in the selected room. Checks mirror the /api/shelves route.
    function addShelf(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!room) return setError("Create or select a room first.");
        const name = shelfName.trim();
        if (!name) return setError("Give the shelf a name. Spaces alone don't count.");
        if (roomShelves.some((entry) => entry.name.toLowerCase() === name.toLowerCase())) {
            return setError("That shelf name is already in this room.");
        }
        // Same size limits as the server (1-6 levels, 1-8 slots). Keep both in sync.
        if (!Number.isInteger(levels) || levels < 1 || levels > 6 || !Number.isInteger(slots) || slots < 1 || slots > 8) {
            return setError("Use 1 to 6 levels and 1 to 8 positions per level.");
        }

        const newShelf: Shelf = { id: crypto.randomUUID(), roomId, name, levels, slots };
        updateData({ ...data, shelves: [...data.shelves, newShelf] }, `Created ${name}.`);
        saveShelfToServer(newShelf);

        setShelfId(newShelf.id);
        setSelectedItemId(null);
        setShelfName("");
    }

    /**
     * Called by ItemForm on submit. Validates, then adds a new item or
     * updates the selected one. Returns an error message for the form to
     * show, or null on success.
     */
    function saveItem(details: ItemDetails): string | null {
        const destination = data.shelves.find((entry) => entry.id === details.shelfId);
        if (!details.name.trim()) return "Enter an item name. Spaces alone don't count.";
        if (!destination) return "Choose a shelf first.";
        // Levels and slots are 0-based: valid values run from 0 to levels - 1 and
        // 0 to slots - 1. (The UI shows them to users as 1-based.)
        if (!Number.isInteger(details.level) || details.level < 0 || details.level >= destination.levels ||
            !Number.isInteger(details.slot) || details.slot < 0 || details.slot >= destination.slots) {
            return "Choose a level and position inside this shelf.";
        }

        // One item per position keeps the first version easy to arrange.
        // The item being edited is skipped, so it can stay in its own position.
        const occupied = data.items.some((item) => item.id !== selectedItemId &&
            item.shelfId === details.shelfId && item.level === details.level && item.slot === details.slot);
        if (occupied) return "That position is occupied. Choose an open position.";

        // Keep the existing ID when editing; make a new one when adding.
        const savedItem: Item = {
            ...details,
            id: selectedItem?.id ?? crypto.randomUUID(),
            name: details.name.trim(),
            description: details.description.trim(),
        };

        // Editing: replace the item in place. Adding: append it.
        const items = selectedItem
            ? data.items.map((item) => item.id === selectedItem.id ? savedItem : item)
            : [...data.items, savedItem];

        updateData({ ...data, items }, `${savedItem.name} ${selectedItem ? "updated" : "added"}.`);
        // Jump to the destination shelf, since the item may have moved.
        setRoomId(destination.roomId);
        setShelfId(destination.id);

        // Edits use PUT. New items use POST; bumping formNumber clears the form.
        if (selectedItem) {
            updateItemOnServer(savedItem);
        } else {
            setFormNumber((number) => number + 1);
            saveItemToServer(savedItem);
        }

        return null;
    }

    // Remove an item: update the screen, close the editor if it was showing
    // this item, then delete it on the server.
    function removeItem(id: string) {
        updateData(
            { ...data, items: data.items.filter((item) => item.id !== id) },
            "Item removed."
        );

        if (selectedItemId === id) {
            setSelectedItemId(null);
        }

        deleteItemFromServer(id);
    }

    // Remove the selected shelf, only if it has no items. The button is
    // already disabled in that case; this guard double-checks, and the
    // server checks again before deleting.
    function removeShelf() {
        if (!shelf || data.items.some((item) => item.shelfId === shelf.id)) return;
        const shelves = data.shelves.filter((entry) => entry.id !== shelf.id);
        updateData({ ...data, shelves }, "Empty shelf removed.");
        deleteShelfFromServer(shelf.id);
        setShelfId(shelves.find((entry) => entry.roomId === roomId)?.id ?? "");
        setSelectedItemId(null);
    }

    // Remove the selected room, only if it has no shelves, then select the
    // first remaining room. The server checks again before deleting.
    function removeRoom() {
        if (!room || roomShelves.length > 0) return;
        const rooms = data.rooms.filter((entry) => entry.id !== room.id);
        updateData({ ...data, rooms }, "Empty room removed.");
        deleteRoomFromServer(room.id);
        const nextRoom = rooms[0]?.id ?? "";
        setRoomId(nextRoom);
        setShelfId(data.shelves.find((entry) => entry.roomId === nextRoom)?.id ?? "");
        setSelectedItemId(null);
    }

    // Fill an empty organizer with sample data, then save it to the database.
    function loadExample() {
        // The example button is only offered when there are no rooms to replace.
        if (data.rooms.length > 0) return;
        const example = createExampleData();
        updateData(example, "Example collection loaded. You can edit it or add your own rooms.");
        saveExampleToServer(example);
        setRoomId(example.rooms[0].id);
        setShelfId(example.shelves[0].id);
        setSelectedItemId(null);
    }


    // ---- Search ---------------------------------------------------------
    // With a search term, match items in every room by name, type,
    // description, shelf, and room (ignoring case). Without one, show the
    // current room's items.
    const query = search.trim().toLowerCase();
    const visibleItems = query ? data.items.filter((item) => {
        const itemShelf = data.shelves.find((entry) => entry.id === item.shelfId);
        const itemRoom = data.rooms.find((entry) => entry.id === itemShelf?.roomId);
        return `${item.name} ${item.type} ${item.description} ${itemShelf?.name} ${itemRoom?.name}`.toLowerCase().includes(query);
    }) : roomItems;
    // Disables "Remove empty shelf" when the selected shelf has items.
    const shelfHasItems = data.items.some((item) => item.shelfId === shelfId);


    // ---- Layout ---------------------------------------------------------
    // Three columns: rooms & shelves | 3D view + item list | item editor
    return (
        <main className="ss-page">
            <div className="ss-shell">

                <header className="ss-header">
                    <div>
                        <p className="ss-eyebrow">Collection workspace</p>
                        <h1>ShelfSpace 3D</h1>
                        <p className="ss-subtitle">A place for everything. See where it belongs.</p>
                    </div>
                    <div className="ss-header-links">
                        <span className="ss-badge">Saved in the Database</span>
                        <Link href="/" className="ss-home-link">Back to home</Link>
                    </div>
                </header>

                {/* Status messages. aria-live="polite" makes screen readers announce changes. */}
                <div className="ss-messages" aria-live="polite">
                    {!loaded && <p role="status">Opening your collection...</p>}
                    {notice && <p role="status">{notice}</p>}
                    {storageError && <p className="ss-error" role="alert">{storageError}</p>}
                    {error && <p className="ss-error" role="alert">{error}</p>}
                </div>


                <div className="ss-workspace">
                    {/* Left column: room picker, new room and shelf forms, cleanup. */}
                    <aside className="ss-panel ss-locations" aria-labelledby="locations-title">
                        <p className="ss-eyebrow">Your space</p>
                        <h2 id="locations-title">Rooms & shelves</h2>

                        <label className="ss-field">
                            Current room
                            <select value={roomId} disabled={!loaded || !data.rooms.length} onChange={(event) => selectRoom(event.target.value)}>
                                {!data.rooms.length && <option value="">No rooms yet</option>}
                                {data.rooms.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                            </select>
                        </label>

                        <form onSubmit={addRoom} className="ss-small-form">
                            <label className="ss-field">
                                New room name
                                <input value={roomName} onChange={(event) => setRoomName(event.target.value)} required disabled={!loaded} placeholder="e.g. Mineral Gallery" />
                            </label>
                            <button className="ss-button ss-button-secondary" disabled={!loaded}>Create room</button>
                        </form>

                        {/* Only offered when there are no rooms, so it never overwrites data. */}
                        {loaded && !data.rooms.length && (
                            <button type="button" className="ss-button ss-button-primary" onClick={loadExample}>Start with an example</button>
                        )}

                        <div className="ss-divider" />
                        <h3>Shelves in this room</h3>
                        {/* Each shelf button shows used / total positions. */}
                        <div className="ss-shelf-list">
                            {roomShelves.map((entry) => (
                                <button type="button" key={entry.id} aria-pressed={shelfId === entry.id}
                                    className={`ss-shelf-button ${shelfId === entry.id ? "ss-selected" : ""}`} onClick={() => selectShelf(entry.id)}>
                                    <span>{entry.name}</span>
                                    <small>{data.items.filter((item) => item.shelfId === entry.id).length} / {entry.levels * entry.slots} positions</small>
                                </button>
                            ))}
                            {!roomShelves.length && <p className="ss-note">Add a shelf to give your items a place.</p>}
                        </div>

                        <form onSubmit={addShelf} className="ss-small-form">
                            {/* A disabled fieldset turns off every input inside until a room is selected. */}
                            <fieldset disabled={!loaded || !room}>
                                <label className="ss-field">
                                    New shelf or case name
                                    <input value={shelfName} onChange={(event) => setShelfName(event.target.value)} required placeholder="e.g. Display A" />
                                </label>
                                <div className="ss-form-grid">
                                    <label className="ss-field">Levels
                                        <input type="number" min="1" max="6" value={levels} onChange={(event) => setLevels(Number(event.target.value))} required />
                                    </label>
                                    <label className="ss-field">Positions / level
                                        <input type="number" min="1" max="8" value={slots} onChange={(event) => setSlots(Number(event.target.value))} required />
                                    </label>
                                </div>
                                <button className="ss-button ss-button-secondary">Create shelf</button>
                            </fieldset>
                        </form>

                        {/* A shelf must be empty to remove, and a room must have no shelves. */}
                        <details className="ss-cleanup">
                            <summary>Remove empty spaces</summary>
                            <p className="ss-note">Remove items before deleting a shelf. Remove shelves before deleting a room.</p>
                            <button type="button" className="ss-button ss-button-secondary" disabled={!shelf || shelfHasItems} onClick={removeShelf}>Remove empty shelf</button>
                            <button type="button" className="ss-button ss-button-secondary" disabled={!room || roomShelves.length > 0} onClick={removeRoom}>Remove empty room</button>
                        </details>
                    </aside>


                    {/* Center column: 3D view and item list. */}
                    <div className="ss-center">
                        <section className="ss-panel ss-view-panel" aria-labelledby="view-title">
                            <div className="ss-section-header">
                                <div>
                                    <p className="ss-eyebrow">Room view</p>
                                    <h2 id="view-title">{room?.name ?? "Your next collection starts here"}</h2>
                                </div>
                                <button type="button" className="ss-button ss-button-secondary" onClick={() => setViewNumber(viewNumber + 1)} disabled={!room}>Reset view</button>
                            </div>
                            <div className="ss-scene">
                                {/* The key includes roomId, shelf count, and viewNumber. A change to any
                                    of them remounts the scene: new room, new shelf, or "Reset view". */}
                                {loaded && room ? (
                                    <Scene key={`${roomId}:${roomShelves.length}:${viewNumber}`} room={room} shelves={roomShelves} items={roomItems}
                                        selectedItemId={selectedItemId} selectedShelfId={shelfId}
                                        onSelectItem={selectItem} onSelectShelf={selectShelf} />
                                ) : <p className="ss-scene-message">Create a room or load the example to begin.</p>}
                            </div>
                            <p className="ss-view-help">Drag to look around · Scroll or pinch to zoom · Select an item to edit it</p>
                            <div className="ss-room-summary">
                                <span>{roomShelves.length} shelves</span><span>{roomItems.length} items</span>
                                {/* Open positions = total capacity of this room's shelves minus its items. */}
                                <span>{roomShelves.reduce((total, entry) => total + entry.levels * entry.slots, 0) - roomItems.length} open positions</span>
                            </div>
                        </section>


                        <section className="ss-panel" aria-labelledby="items-title">
                            <div className="ss-section-header">
                                <h2 id="items-title">{query ? "Search results" : "Items in this room"}</h2>
                                <span className="ss-count">{visibleItems.length}</span>
                            </div>
                            <label className="ss-field ss-search">
                                Search all rooms
                                <input type="search" placeholder="Find an item, room, or shelf..." value={search} onChange={(event) => setSearch(event.target.value)} />
                            </label>

                            <ul className="ss-item-list">
                                {/* Level and slot are stored 0-based and shown 1-based (+ 1). */}
                                {visibleItems.map((item) => {
                                    const itemShelf = data.shelves.find((entry) => entry.id === item.shelfId);
                                    const itemRoom = data.rooms.find((entry) => entry.id === itemShelf?.roomId);
                                    return (
                                        <li key={item.id} className={selectedItemId === item.id ? "ss-item-row ss-selected" : "ss-item-row"}>
                                            <button type="button" className="ss-item-select" onClick={() => selectItem(item.id)} aria-pressed={selectedItemId === item.id}>
                                                {/* Colored dot per item type; the color comes from the ss-type-<type> CSS class. */}
                                                <span className={`ss-type-dot ss-type-${item.type.toLowerCase()}`} aria-hidden="true" />
                                                <span><strong>{item.name}</strong><small>{itemRoom?.name} / {itemShelf?.name} · Level {item.level + 1}, Position {item.slot + 1}</small></span>
                                            </button>
                                            <span className="ss-item-type">{item.type}</span>
                                            <button type="button" className="ss-remove" aria-label={`Remove ${item.name}`} onClick={() => removeItem(item.id)}>Remove</button>
                                        </li>
                                    );
                                })}
                            </ul>
                            {loaded && !visibleItems.length && <p className="ss-empty">{query ? "No items match your search." : "No items here yet. Add one using the item form."}</p>}
                        </section>
                    </div>


                    {/* Right column: add or edit an item. */}
                    <aside className="ss-panel ss-editor" aria-labelledby="editor-title">
                        <div className="ss-section-header">
                            <div>
                                <p className="ss-eyebrow">Item details</p>
                                <h2 id="editor-title">{selectedItem ? "Edit selected item" : "Add an item"}</h2>
                            </div>
                            {selectedItem && <button type="button" className="ss-button ss-button-secondary" onClick={() => setSelectedItemId(null)}>New item</button>}
                        </div>
                        <p className="ss-note">Choose a shelf, level, and open position. Saving updates the 3D view too.</p>

                        {/* Barcode lookup can pass item details into this same form later. */}
                        {/* The key decides when the form resets: editing a different item,
                            changing shelf, or after adding an item (formNumber). formShelves
                            shows "Room / Shelf" names so items can move between rooms. */}
                        <ItemForm key={selectedItem ? `edit:${selectedItem.id}` : `add:${shelfId}:${formNumber}`}
                            shelves={formShelves} items={data.items} item={selectedItem} defaultShelfId={shelfId}
                            onSave={saveItem} onCancel={() => setSelectedItemId(null)} disabled={!loaded || !data.shelves.length} />

                        {selectedItem && <button type="button" className="ss-button ss-button-danger" onClick={() => removeItem(selectedItem.id)}>Remove selected item</button>}
                        {!data.shelves.length && <p className="ss-note">Create a room and shelf first.</p>}
                    </aside>
                </div>

                <footer className="ss-footer">Working team template · Collection data is loaded from a Cloudflare D1 database.</footer>
            </div>
        </main>
    );
}