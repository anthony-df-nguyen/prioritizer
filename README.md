# Electron Prioritizer – Developer Workflow Guide

This document explains **exactly** how to add new database tables, queries, IPC handlers, routes, and renderer APIs **without breaking type safety**.

It is designed to be followed **step‑by‑step every time** you add or modify functionality.

---

## Architecture Overview

The app is split into three strict layers:

1. **Database + Business Logic (Electron main process)**
2. **Shared IPC contract (types only)**
3. **Renderer (Next.js UI)**

```
Renderer (Next.js)
  ↓ window.api
Preload (typed bridge)
  ↓ ipcRenderer.invoke
Electron IPC handlers
  ↓ repositories
Drizzle / SQLite
```

### Key folders

```
electron/
  db/schema/          # Drizzle tables + DB types (InferSelectModel / InferInsertModel)
  repositories/       # DB queries only — one folder per entity with a barrel index.ts
  ipc/                # IPC handlers (main process) — one file per entity
  preload.ts          # window.api bridge

shared/ipc/
  routes.ts           # IpcRoutes type map (SOURCE OF TRUTH for input/output types)
  types.ts            # RouteKey, InputOf<K>, OutputOf<K> helpers
  channels.ts         # IPC string constants (IPC object) + IpcChannel union type
  result.ts           # IpcResult<T> — { ok: true, data } | { ok: false, error }
  schemas.ts          # Zod validation schemas for every route

app/                  # Next.js UI (renderer)
types/
  electron.d.ts       # Window.api type declaration for the renderer
```

---

## Golden Rules (Do Not Break These)

* **Renderer never imports Electron or DB code**
* **Renderer only talks to `window.api`**
* **Every IPC route must exist in `shared/ipc/routes.ts`**
* **Every IPC response must return `IpcResult<T>`**
* **Repositories never know about IPC or Electron**
* **Preload must stay minimal**

If these rules are followed, type safety is guaranteed end‑to‑end.

---

## 1. Adding or Modifying a Database Table

### 1.1 Create or update a Drizzle schema

Add a new file or update an existing one:

```
electron/db/schema/<table>.ts
```

Export the table, its relations (if any), and its inferred TypeScript types:

```ts
import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";
import { InferInsertModel, InferSelectModel, relations } from "drizzle-orm";
import { projects } from "./projects";

export const widgets = sqliteTable(
  "widgets",
  {
    id: text("id").primaryKey().notNull(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdOn: text("created_on").notNull(),
    updatedOn: text("updated_on").notNull(),
    archived: integer("archived").notNull().default(0),
  },
  (t) => ({
    projectIdIdx: index("widgets_project_id_idx").on(t.projectId),
  })
);

export const widgetsRelations = relations(widgets, ({ one }) => ({
  project: one(projects, {
    fields: [widgets.projectId],
    references: [projects.id],
  }),
}));

export type Widget = InferSelectModel<typeof widgets>;
export type NewWidget = InferInsertModel<typeof widgets>;
```

### 1.2 Export the table from the schema barrel

In `electron/db/schema/index.ts`:

```ts
export * from "./widgets";
```

### 1.3 Generate a migration

```bash
yarn drizzle-kit generate
```

### 1.4 Apply migrations locally

```bash
yarn db:migrate
```

---

## 2. Adding Database Queries (Repository Layer)

Repositories live in:

```
electron/repositories/<entity>/
```

Use one file per operation type and re-export from a barrel `index.ts`. This matches the pattern used by `drivers/` and `items/`.

### Rules for repositories

* DB only — no IPC, no Electron imports
* Must return JSON‑serializable data
* Import DB types from `../../db/schema`

### Structure

```
electron/repositories/widgets/
  create.repo.ts
  read.repo.ts
  update.repo.ts
  index.ts          ← barrel re-export
```

### Example

```ts
// electron/repositories/widgets/create.repo.ts
import { db } from "../../db";
import { widgets, type NewWidget, type Widget } from "../../db/schema";
import { randomUUID } from "crypto";

export async function createWidget(
  input: Pick<NewWidget, "projectId" | "name">
): Promise<Widget> {
  const now = new Date().toISOString();
  const [widget] = await db
    .insert(widgets)
    .values({ id: randomUUID(), ...input, createdOn: now, updatedOn: now })
    .returning();
  return widget;
}
```

```ts
// electron/repositories/widgets/read.repo.ts
import { db } from "../../db";
import { widgets, type Widget } from "../../db/schema";
import { eq } from "drizzle-orm";

export function listWidgetsByProject(projectId: string): Promise<Widget[]> {
  return db.select().from(widgets).where(eq(widgets.projectId, projectId));
}
```

```ts
// electron/repositories/widgets/index.ts
export * from "./create.repo";
export * from "./read.repo";
export * from "./update.repo";
```

For simpler entities with few operations a single file (`widgets.repo.ts`) is acceptable, as seen with `projects.repo.ts` and `scoringScaleOptions.repo.ts`.

---

## 3. Adding Zod Schemas

All Zod validation schemas live in:

```
shared/ipc/schemas.ts
```

Add a schema for each route that accepts input:

```ts
// shared/ipc/schemas.ts
export const WidgetsListByProjectSchema = z.object({
  projectId: z.string().min(1),
});

export const WidgetsCreateSchema = z.object({
  projectId: z.string().min(1),
  name: z.string().min(1),
});

export const WidgetsUpdateSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).optional(),
  archived: z.number().int().optional(),
});
```

---

## 4. Defining the IPC Contract

The **single source of truth** for IPC lives in:

```
shared/ipc/routes.ts
```

Import your DB types at the top and add a route for every operation:

```ts
// shared/ipc/routes.ts
import type { Widget, NewWidget } from "../../electron/db/schema/";

export type IpcRoutes = {
  // ... existing routes ...

  "widgets:listByProject": {
    input: { projectId: string };
    output: Widget[];
  };
  "widgets:create": {
    input: Pick<NewWidget, "projectId" | "name">;
    output: Widget;
  };
  "widgets:update": {
    input: Pick<Widget, "id"> & Partial<Pick<Widget, "name" | "archived">>;
    output: Widget;
  };
};
```

All IPC responses are automatically wrapped by `createIpcHandler`:

```ts
{ ok: true, data: T }
{ ok: false, error: { code, message, details? } }
```

The helpers in `shared/ipc/types.ts` let you extract types anywhere:

```ts
import type { RouteKey, InputOf, OutputOf } from "../shared/ipc/types";

type CreateInput = InputOf<"widgets:create">;   // { projectId: string; name: string }
type CreateOutput = OutputOf<"widgets:create">; // Widget
```

---

## 5. Adding Route Constants

In `shared/ipc/channels.ts`, add the new entity group and update the `IpcChannel` union type:

```ts
export const IPC = {
  // ... existing ...
  widgets: {
    listByProject: "widgets:listByProject",
    create: "widgets:create",
    update: "widgets:update",
  },
} as const;

export type IpcChannel =
  // ... existing unions ...
  | (typeof IPC.widgets)[keyof typeof IPC.widgets];
```

---

## 6. Implementing the IPC Handler (Electron Main)

### 6.1 Create a handler file

```
electron/ipc/widgets.ipc.ts
```

Wrap all handlers in a `registerWidgetsIpc()` function. Use Zod schemas for input validation:

```ts
import { ipcMain } from "electron";
import { createIpcHandler } from "./_shared";
import * as widgetsRepo from "../repositories/widgets";
import {
  WidgetsListByProjectSchema,
  WidgetsCreateSchema,
  WidgetsUpdateSchema,
} from "../../shared/ipc/schemas";

export function registerWidgetsIpc() {
  ipcMain.handle(
    "widgets:listByProject",
    createIpcHandler({
      schema: WidgetsListByProjectSchema,
      handler: async (_event, input) => {
        return widgetsRepo.listWidgetsByProject(input.projectId);
      },
    })
  );

  ipcMain.handle(
    "widgets:create",
    createIpcHandler({
      schema: WidgetsCreateSchema,
      handler: async (_event, input) => {
        return widgetsRepo.createWidget(input);
      },
    })
  );

  ipcMain.handle(
    "widgets:update",
    createIpcHandler({
      schema: WidgetsUpdateSchema,
      handler: async (_event, input) => {
        return widgetsRepo.updateWidget(input);
      },
    })
  );
}
```

### 6.2 Register the handler in the index

In `electron/ipc/index.ts`, import and call your registration function:

```ts
import { registerWidgetsIpc } from "./widgets.ipc";

export function registerIpcHandlers() {
  // ... existing registrations ...
  registerWidgetsIpc();
}
```

---

## 7. Exposing IPC via Preload

In `electron/preload.ts`, add a convenience wrapper using `InputOf<K>`:

```ts
import type { RouteKey, InputOf, OutputOf } from "../shared/ipc/types";

// Add to the contextBridge.exposeInMainWorld("api", { ... }) object:
widgets: {
  listByProject: (input: InputOf<"widgets:listByProject">) =>
    invoke("widgets:listByProject", input),
  create: (input: InputOf<"widgets:create">) =>
    invoke("widgets:create", input),
  update: (input: InputOf<"widgets:update">) =>
    invoke("widgets:update", input),
},
```

The generic `invoke` function already handles typing end‑to‑end — the wrappers are convenience only.

---

## 8. Renderer Typings (`window.api`)

In `types/electron.d.ts`, add your new group to the `Window` interface using `InputOf` and `OutputOf`:

```ts
import type { RouteKey, InputOf, OutputOf } from "../shared/ipc/routes";
import type { IpcResult } from "../shared/ipc/result";

declare global {
  interface Window {
    api: {
      // ... existing ...
      widgets: {
        listByProject: (
          input: InputOf<"widgets:listByProject">
        ) => Promise<IpcResult<OutputOf<"widgets:listByProject">>>;
        create: (
          input: InputOf<"widgets:create">
        ) => Promise<IpcResult<OutputOf<"widgets:create">>>;
        update: (
          input: InputOf<"widgets:update">
        ) => Promise<IpcResult<OutputOf<"widgets:update">>>;
      };
    };
  }
}
```

---

## 9. Calling from the Renderer

```ts
const res = await window.api.widgets.create({ projectId, name: "My Widget" });

if (!res.ok) {
  console.error(res.error);
  return;
}

console.log(res.data); // Widget
```

Or use the generic invoke directly:

```ts
const res = await window.api.invoke("widgets:create", { projectId, name: "My Widget" });
```

---

## 10. Debug Checklist

### Preload fails to load

* `sandbox: false` must be set in the BrowserWindow options
* Ensure preload path points to `dist-electron/electron/preload.js`

### IPC not firing

* Route key exists in `shared/ipc/routes.ts`
* Handler registered via `registerXxxIpc()` called from `electron/ipc/index.ts`
* Preload uses the same route key string

### Types missing in renderer

* `types/electron.d.ts` is included in `tsconfig.json`
* Using `window.api`, not `ipcRenderer` directly

### Zod validation error returned

* Check that the Zod schema in `shared/ipc/schemas.ts` matches the route's `input` type in `routes.ts`

---

## Final Checklist (Use This Every Time)

| Step | File(s) | What to do |
|------|---------|------------|
| 1 | `electron/db/schema/<entity>.ts` | Define Drizzle table, relations, export `Type` and `NewType` |
| 2 | `electron/db/schema/index.ts` | `export * from "./<entity>"` |
| 3 | Run `yarn drizzle-kit generate` then `yarn db:migrate` | Generate and apply migration |
| 4 | `electron/repositories/<entity>/` | Create `create.repo.ts`, `read.repo.ts`, etc. + `index.ts` barrel |
| 5 | `shared/ipc/schemas.ts` | Add Zod schema(s) for each route input |
| 6 | `shared/ipc/routes.ts` | Add route(s) to `IpcRoutes` with `input` and `output` types |
| 7 | `shared/ipc/channels.ts` | Add route string constants and update `IpcChannel` union |
| 8 | `electron/ipc/<entity>.ipc.ts` | Create `registerEntityIpc()` with `ipcMain.handle` + `createIpcHandler` |
| 9 | `electron/ipc/index.ts` | Call `registerEntityIpc()` inside `registerIpcHandlers()` |
| 10 | `electron/preload.ts` | Add convenience wrappers using `InputOf<K>` |
| 11 | `types/electron.d.ts` | Add group to `Window.api` using `InputOf` / `OutputOf` |
