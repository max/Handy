import React, { useEffect, useState, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  getKeyName,
  formatKeyCombination,
  normalizeKey,
} from "../../lib/utils/keyboard";
import { ResetButton } from "../ui/ResetButton";
import { SettingContainer } from "../ui/SettingContainer";
import { useSettings } from "../../hooks/useSettings";
import { useOsType } from "../../hooks/useOsType";
import { commands } from "@/bindings";
import { toast } from "sonner";

interface GlobalShortcutInputProps {
  descriptionMode?: "inline" | "tooltip";
  grouped?: boolean;
  shortcutId: string;
  disabled?: boolean;
}

interface EditingState {
  id: string;
  index: number | null;
}

const sortKeysForShortcut = (keys: string[]): string[] => {
  const modifiers = [
    "ctrl",
    "control",
    "shift",
    "alt",
    "option",
    "meta",
    "command",
    "cmd",
    "super",
    "win",
    "windows",
  ];

  return [...keys].sort((a, b) => {
    const aIsModifier = modifiers.includes(a.toLowerCase());
    const bIsModifier = modifiers.includes(b.toLowerCase());
    if (aIsModifier && !bIsModifier) return -1;
    if (!aIsModifier && bIsModifier) return 1;
    return 0;
  });
};

export const GlobalShortcutInput: React.FC<GlobalShortcutInputProps> = ({
  descriptionMode = "tooltip",
  grouped = false,
  shortcutId,
  disabled = false,
}) => {
  const { t } = useTranslation();
  const { getSetting, updateBinding, resetBinding, isUpdating, isLoading } =
    useSettings();
  const [keyPressed, setKeyPressed] = useState<string[]>([]);
  const [recordedKeys, setRecordedKeys] = useState<string[]>([]);
  const [editing, setEditing] = useState<EditingState | null>(null);
  const [originalBindings, setOriginalBindings] = useState<string[]>([]);
  const editingRef = useRef<HTMLDivElement | null>(null);
  const osType = useOsType();

  const bindings = getSetting("bindings") || {};

  useEffect(() => {
    if (!editing) return;

    let cleanup = false;

    const cancelEditing = async () => {
      if (!editing) return;
      if (originalBindings.length > 0) {
        try {
          await updateBinding(editing.id, originalBindings);
        } catch (error) {
          console.error("Failed to restore original bindings:", error);
          toast.error(t("settings.general.shortcut.errors.restore"));
        }
      } else {
        await commands.resumeBinding(editing.id).catch(console.error);
      }
      setEditing(null);
      setKeyPressed([]);
      setRecordedKeys([]);
      setOriginalBindings([]);
    };

    const handleKeyDown = async (e: KeyboardEvent) => {
      if (cleanup) return;
      if (e.repeat) return;
      if (e.key === "Escape") {
        await cancelEditing();
        return;
      }

      e.preventDefault();
      const key = normalizeKey(getKeyName(e, osType));

      if (!keyPressed.includes(key)) {
        setKeyPressed((prev) => [...prev, key]);
        if (!recordedKeys.includes(key)) {
          setRecordedKeys((prev) => [...prev, key]);
        }
      }
    };

    const handleKeyUp = async (e: KeyboardEvent) => {
      if (cleanup || !editing) return;
      e.preventDefault();

      const key = normalizeKey(getKeyName(e, osType));
      setKeyPressed((prev) => prev.filter((k) => k !== key));

      const updatedKeyPressed = keyPressed.filter((k) => k !== key);
      if (updatedKeyPressed.length === 0 && recordedKeys.length > 0) {
        const newShortcut = sortKeysForShortcut(recordedKeys).join("+");
        const currentBindings = [
          ...(bindings[editing.id]?.current_bindings || []),
        ];

        let nextBindings = currentBindings;
        if (editing.index === null) {
          if (!nextBindings.includes(newShortcut)) {
            nextBindings = [...nextBindings, newShortcut];
          }
        } else {
          nextBindings = [...nextBindings];
          nextBindings[editing.index] = newShortcut;
        }

        nextBindings = Array.from(new Set(nextBindings.filter(Boolean)));

        try {
          await updateBinding(editing.id, nextBindings);
        } catch (error) {
          console.error("Failed to change bindings:", error);
          toast.error(
            t("settings.general.shortcut.errors.set", {
              error: String(error),
            }),
          );

          if (originalBindings.length > 0) {
            try {
              await updateBinding(editing.id, originalBindings);
            } catch (resetError) {
              console.error("Failed to reset bindings:", resetError);
              toast.error(t("settings.general.shortcut.errors.reset"));
            }
          }
        }

        setEditing(null);
        setKeyPressed([]);
        setRecordedKeys([]);
        setOriginalBindings([]);
      }
    };

    const handleClickOutside = async (e: MouseEvent) => {
      if (cleanup) return;
      if (
        editingRef.current &&
        !editingRef.current.contains(e.target as Node)
      ) {
        await cancelEditing();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("click", handleClickOutside);

    return () => {
      cleanup = true;
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("click", handleClickOutside);
    };
  }, [
    editing,
    keyPressed,
    recordedKeys,
    bindings,
    originalBindings,
    updateBinding,
    osType,
    t,
  ]);

  const startRecording = async (id: string, index: number | null) => {
    if (editing?.id === id && editing.index === index) return;

    await commands.suspendBinding(id).catch(console.error);

    setOriginalBindings([...(bindings[id]?.current_bindings || [])]);
    setEditing({ id, index });
    setKeyPressed([]);
    setRecordedKeys([]);
  };

  const removeBinding = async (id: string, index: number) => {
    const currentBindings = [...(bindings[id]?.current_bindings || [])];
    if (currentBindings.length <= 1) {
      toast.error("At least one shortcut is required");
      return;
    }

    const nextBindings = currentBindings.filter((_, i) => i !== index);
    try {
      await updateBinding(id, nextBindings);
    } catch (error) {
      console.error("Failed to remove binding:", error);
      toast.error(
        t("settings.general.shortcut.errors.set", { error: String(error) }),
      );
    }
  };

  const formatCurrentKeys = (): string => {
    if (recordedKeys.length === 0)
      return t("settings.general.shortcut.pressKeys");

    return formatKeyCombination(recordedKeys.join("+"), osType);
  };

  if (isLoading) {
    return (
      <SettingContainer
        title={t("settings.general.shortcut.title")}
        description={t("settings.general.shortcut.description")}
        descriptionMode={descriptionMode}
        grouped={grouped}
      >
        <div className="text-sm text-mid-gray">
          {t("settings.general.shortcut.loading")}
        </div>
      </SettingContainer>
    );
  }

  if (Object.keys(bindings).length === 0) {
    return (
      <SettingContainer
        title={t("settings.general.shortcut.title")}
        description={t("settings.general.shortcut.description")}
        descriptionMode={descriptionMode}
        grouped={grouped}
      >
        <div className="text-sm text-mid-gray">
          {t("settings.general.shortcut.none")}
        </div>
      </SettingContainer>
    );
  }

  const binding = bindings[shortcutId];
  if (!binding) {
    return (
      <SettingContainer
        title={t("settings.general.shortcut.title")}
        description={t("settings.general.shortcut.notFound")}
        descriptionMode={descriptionMode}
        grouped={grouped}
      >
        <div className="text-sm text-mid-gray">
          {t("settings.general.shortcut.none")}
        </div>
      </SettingContainer>
    );
  }

  const currentBindings = binding.current_bindings || [];

  const translatedName = t(
    `settings.general.shortcut.bindings.${shortcutId}.name`,
    binding.name,
  );
  const translatedDescription = t(
    `settings.general.shortcut.bindings.${shortcutId}.description`,
    binding.description,
  );

  return (
    <SettingContainer
      title={translatedName}
      description={translatedDescription}
      descriptionMode={descriptionMode}
      grouped={grouped}
      disabled={disabled}
      layout="horizontal"
    >
      <div className="flex flex-wrap items-center gap-1">
        {currentBindings.map((shortcut: string, index: number) => {
          const isEditing =
            editing?.id === shortcutId && editing.index === index;
          return (
            <div
              key={`${shortcutId}-${index}`}
              className="flex items-center gap-1"
            >
              {isEditing ? (
                <div
                  ref={editingRef}
                  className="px-2 py-1 text-sm font-semibold border border-logo-primary bg-logo-primary/30 rounded-md"
                >
                  {formatCurrentKeys()}
                </div>
              ) : (
                <div
                  className="px-2 py-1 text-sm font-semibold bg-mid-gray/10 border border-mid-gray/80 hover:bg-logo-primary/10 rounded-md cursor-pointer hover:border-logo-primary"
                  onClick={() => startRecording(shortcutId, index)}
                >
                  {formatKeyCombination(shortcut, osType)}
                </div>
              )}
              <button
                type="button"
                className="px-1 text-xs text-mid-gray hover:text-white"
                onClick={() => removeBinding(shortcutId, index)}
                aria-label="Remove shortcut"
              >
                x
              </button>
            </div>
          );
        })}

        {editing?.id === shortcutId && editing.index === null ? (
          <div
            ref={editingRef}
            className="px-2 py-1 text-sm font-semibold border border-logo-primary bg-logo-primary/30 rounded-md"
          >
            {formatCurrentKeys()}
          </div>
        ) : (
          <button
            type="button"
            className="px-2 py-1 text-sm font-semibold bg-mid-gray/10 border border-mid-gray/80 hover:bg-logo-primary/10 rounded-md cursor-pointer hover:border-logo-primary"
            onClick={() => startRecording(shortcutId, null)}
          >
            + Add
          </button>
        )}

        <ResetButton
          onClick={() => resetBinding(shortcutId)}
          disabled={isUpdating(`binding_${shortcutId}`)}
        />
      </div>
    </SettingContainer>
  );
};
