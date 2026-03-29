"use client";
import { useState } from "react";
import PageHeader from "../components/AppShell/PageHeader";
import Initalization from "../components/AppShell/Initialization";
import { CreateItemForm } from "./forms/CreateItemForm";
import { CreateCriteriaForm } from "../decision-criteria/forms/CreateCriteria";
import { useItems } from "../context/ItemsContext";
import { useProjects, useDrivers } from "../context/DataContext";
import { ScaleIcon } from "@heroicons/react/24/outline";
import Table from "./table/Table";

const ItemsList = () => {
  const [createMode, handleCreateMode] = useState<string | null>(null);
  const { activeProjectId, hasProjects } = useProjects();
  const { hasDrivers } = useDrivers();
  const { refreshItems } = useItems();
  return (
    <div>
      <PageHeader
        title="Prioritize"
        actionButton={false}
        description="A folder groups together the items and scoring criteria for a specific initiative or problem space. It provides a focused context so prioritization is clear, consistent, and tailored to a single goal."
        icon={<ScaleIcon height={32} width={32} />}
      />
      {(!hasProjects || !hasDrivers) && <Initalization />}
      {hasProjects && hasDrivers && (
        <div>
          <div className="flex items-center gap-2 my-4">
            <button
              className="button bgPrimary bgHover"
              onClick={() => handleCreateMode("item")}
            >
              Add Item Row
            </button>
            <button
              className="button bgCancel bgHover"
              onClick={async () => {
                await window.api.items.updateAllItemScores({
                  projectId: activeProjectId as string,
                });
                refreshItems();
              }}
            >
              Recalculate Scores
            </button>
            <div className="flex-1"></div>
            <button
              className="button bgPrimary bgHover"
              onClick={() => handleCreateMode("driver")}
            >
              Add Criteria Column
            </button>
          </div>
          {/* Create Form for Items */}
          {createMode === "item" && (
            <CreateItemForm onCancel={() => handleCreateMode(null)} />
          )}
          {/* Create Form for Items */}
          {createMode === "driver" && (
            <CreateCriteriaForm onCancel={() => handleCreateMode(null)} />
          )}
          {/* Existing Items */}
          {!createMode && <Table />}
        </div>
      )}
    </div>
  );
};

export default ItemsList;
