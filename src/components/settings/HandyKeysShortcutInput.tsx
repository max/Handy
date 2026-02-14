import React, { useEffect, useState, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import { formatKeyCombination } from "../../lib/utils/keyboard";
import { ResetButton } from "../ui/ResetButton";
import { SettingContainer } from "../ui/SettingContainer";
import { useSettings } from "../../hooks/useSettings";
import { useOsType } from "../../hooks/useOsType";
import { commands } from "@/bindings";
import { toast } from "sonner";

interface HandyKeysShortcutInputProps {
  descriptionMode?: "inline" | "tooltip";
  grouped?: boolean;
  shortcutId: string;
  disabled?: boolean;
}

interface HandyKeysEvent {
  modifiers: string[];
  key: string | null;
  is_key_down: boolean;
  hotkey_string: string;
}

interface EditingState {
  index: number | null;
}

export const HandyKeysShortcutInput: React.FC<HandyKeysShortcutInputProps> = ({
  descriptionMode = "tooltip",
  grouped = false,
  shortcutId,
  disabled = false,
}) => {
  const { t } = useTranslation();
  const { getSetting, updateBinding, resetBinding, isUpdating, isLoading } =
    useSettings();
  const [isRecording, setIsRecording] = useState(false);
  const [currentKeys, setCurrentKeys] = useState<string>("");
  const [originalBindings, setOriginalBindings] = useState<string[]>([]);
  const [editing, setEditing] = useState<EditingState | null>(null);
  const shortcutRef = useRef<HTMLDivElement | null>(null);
  const unlistenRef = useRef<(() => void) | null>(null);
  const currentKeysRef = useRef<string>("");
  const osType = useOsType();

  const bindings = getSetting("bindings") || {};

  const cancelRecording = useCallback(async () => {
    if (!isRecording) return;

    if (unlistenRef.current) {
      unlistenRef.current();
      unlistenRef.current = null;
    }

    await commands.stopHandyKeysRecording().catch(console.error);

    if (originalBindings.length > 0) {
      try {
        await updateBinding(shortcutId, originalBindings);
      } catch (error) {
        console.error("Failed to restore original bindings:", error);
        toast.error(t("settings.general.shortcut.errors.restore"));
      }
    }

    setIsRecording(false);
    setCurrentKeys("");
    currentKeysRef.current = "";
    setOriginalBindings([]);
    setEditing(null);
  }, [isRecording, originalBindings, shortcutId, updateBinding, t]);

  useEffect(() => {
    if (!isRecording || !editing) return;

    let cleanup = false;

    const setupListener = async () => {
      const unlisten = await listen<HandyKeysEvent>(
        "handy-keys-event",
        async (event) => {
          if (cleanup) return;

          const { hotkey_string, is_key_down } = event.payload;

          if (is_key_down && hotkey_string) {
            currentKeysRef.current = hotkey_string;
            setCurrentKeys(hotkey_string);
          } else if (!is_key_down && currentKeysRef.current) {
            const keysToCommit = currentKeysRef.current;
            const currentBindings = [
              ...(bindings[shortcutId]?.current_bindings || []),
            ];
            let nextBindings = currentBindings;

            if (editing.index === null) {
              if (!nextBindings.includes(keysToCommit)) {
                nextBindings = [...nextBindings, keysToCommit];
              }
            } else {
              nextBindings = [...nextBindings];
              nextBindings[editing.index] = keysToCommit;
            }

            nextBindings = Array.from(new Set(nextBindings.filter(Boolean)));

            try {
              await updateBinding(shortcutId, nextBindings);
            } catch (error) {
              console.error("Failed to change binding:", error);
              toast.error(
                t("settings.general.shortcut.errors.set", {
                  error: String(error),
                }),
              );

              if (originalBindings.length > 0) {
                try {
                  await updateBinding(shortcutId, originalBindings);
                } catch (resetError) {
                  console.error("Failed to reset binding:", resetError);
                  toast.error(t("settings.general.shortcut.errors.reset"));
                }
              }
            }

            if (unlistenRef.current) {
              unlistenRef.current();
              unlistenRef.current = null;
            }
            await commands.stopHandyKeysRecording().catch(console.error);
            setIsRecording(false);
            setCurrentKeys("");
            currentKeysRef.current = "";
            setOriginalBindings([]);
            setEditing(null);
          }
        },
      );

      unlistenRef.current = unlisten;
    };

    setupListener();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cancelRecording();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      cleanup = true;
      window.removeEventListener("keydown", handleKeyDown);
      if (unlistenRef.current) {
        unlistenRef.current();
        unlistenRef.current = null;
      }
      commands.stopHandyKeysRecording().catch(console.error);
    };
  }, [
    isRecording,
    editing,
    shortcutId,
    originalBindings,
    bindings,
    updateBinding,
    cancelRecording,
    t,
  ]);

  useEffect(() => {
    if (!isRecording) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (
        shortcutRef.current &&
        !shortcutRef.current.contains(e.target as Node)
      ) {
        cancelRecording();
      }
    };

    window.addEventListener("click", handleClickOutside);
    return () => window.removeEventListener("click", handleClickOutside);
  }, [isRecording, cancelRecording]);

  const startRecording = async (index: number | null) => {
    if (isRecording) return;

    setOriginalBindings([...(bindings[shortcutId]?.current_bindings || [])]);

    try {
      await commands.startHandyKeysRecording(shortcutId);
      setIsRecording(true);
      setCurrentKeys("");
      currentKeysRef.current = "";
      setEditing({ index });
    } catch (error) {
      console.error("Failed to start recording:", error);
      toast.error(
        t("settings.general.shortcut.errors.set", { error: String(error) }),
      );
    }
  };

  const removeBinding = async (index: number) => {
    const currentBindings = [...(bindings[shortcutId]?.current_bindings || [])];
    if (currentBindings.length <= 1) {
      toast.error("At least one shortcut is required");
      return;
    }

    const nextBindings = currentBindings.filter(
      (_: string, i: number) => i !== index,
    );
    try {
      await updateBinding(shortcutId, nextBindings);
    } catch (error) {
      console.error("Failed to remove binding:", error);
      toast.error(
        t("settings.general.shortcut.errors.set", { error: String(error) }),
      );
    }
  };

  const formatCurrentKeys = (): string => {
    if (!currentKeys) return t("settings.general.shortcut.pressKeys");
    return formatKeyCombination(currentKeys, osType);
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

  const translatedName = t(
    `settings.general.shortcut.bindings.${shortcutId}.name`,
    binding.name,
  );
  const translatedDescription = t(
    `settings.general.shortcut.bindings.${shortcutId}.description`,
    binding.description,
  );

  const currentBindings = binding.current_bindings || [];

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
          const isEditing = isRecording && editing?.index === index;
          return (
            <div
              key={`${shortcutId}-${index}`}
              className="flex items-center gap-1"
            >
              {isEditing ? (
                <div
                  ref={shortcutRef}
                  className="px-2 py-1 text-sm font-semibold border border-logo-primary bg-logo-primary/30 rounded-md"
                >
                  {formatCurrentKeys()}
                </div>
              ) : (
                <div
                  className="px-2 py-1 text-sm font-semibold bg-mid-gray/10 border border-mid-gray/80 hover:bg-logo-primary/10 rounded-md cursor-pointer hover:border-logo-primary"
                  onClick={() => startRecording(index)}
                >
                  {formatKeyCombination(shortcut, osType)}
                </div>
              )}
              <button
                type="button"
                className="px-1 text-xs text-mid-gray hover:text-white"
                onClick={() => removeBinding(index)}
                aria-label="Remove shortcut"
              >
                x
              </button>
            </div>
          );
        })}

        {isRecording && editing?.index === null ? (
          <div
            ref={shortcutRef}
            className="px-2 py-1 text-sm font-semibold border border-logo-primary bg-logo-primary/30 rounded-md"
          >
            {formatCurrentKeys()}
          </div>
        ) : (
          <button
            type="button"
            className="px-2 py-1 text-sm font-semibold bg-mid-gray/10 border border-mid-gray/80 hover:bg-logo-primary/10 rounded-md cursor-pointer hover:border-logo-primary"
            onClick={() => startRecording(null)}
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
