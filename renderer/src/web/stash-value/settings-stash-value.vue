<template>
  <div class="flex max-w-md flex-col gap-4 p-2">
    <HotkeysGeneric :hotkeys="hotkeys" />
    <p class="text-gray-500">{{ t("stash_value.help") }}</p>
    <div class="flex flex-col gap-1">
      <div>{{ t("stash_value.history") }}</div>
      <div
        v-for="tab in tabTypes"
        :key="tab"
        class="flex items-center gap-2 pl-4"
      >
        <span class="w-48 shrink-0 whitespace-nowrap capitalize">{{
          tab.replaceAll("_", " ")
        }}</span>
        <input
          type="number"
          min="2"
          max="500"
          class="w-20 rounded bg-gray-900 px-1"
          :value="configWidget.historyLimit?.[tab] ?? DEFAULT_HISTORY_LIMIT"
          @change="setLimit(tab, $event)"
        />
      </div>
      <p class="pl-4 text-gray-500">{{ t("stash_value.history_hint") }}</p>
    </div>
    <div class="flex flex-col gap-1">
      <div class="flex items-center gap-2">
        <span>{{ t("stash_value.session_idle") }}</span>
        <input
          type="number"
          min="1"
          max="240"
          class="w-20 rounded bg-gray-900 px-1"
          :value="
            configWidget.sessionIdleMinutes ?? DEFAULT_SESSION_IDLE_MINUTES
          "
          @change="setSessionIdle"
        />
      </div>
      <p class="pl-4 text-gray-500">{{ t("stash_value.session_idle_hint") }}</p>
    </div>
    <div class="flex flex-wrap gap-2">
      <button v-if="league" class="btn" @click="forget">
        {{
          t(
            confirmingForget
              ? "stash_value.forget_confirm"
              : "stash_value.forget",
            [league],
          )
        }}
      </button>
      <button class="btn" @click="openBackups">
        {{ t("stash_value.open_backups") }}
      </button>
    </div>
    <p v-if="problem" class="text-red-400">
      {{ t(`stash_value.history_${problem}`) }}
    </p>
    <p v-else-if="saveFailed" class="text-red-400">
      {{ t("stash_value.save_failed") }}
    </p>
    <p class="text-gray-500">{{ t("stash_value.backups_hint") }}</p>
  </div>
</template>

<script lang="ts">
export default {
  name: "stash_value.name",
};
</script>

<script setup lang="ts">
import { computed, shallowRef } from "vue";
import { useI18n } from "vue-i18n";
import { configProp, _configModelValue } from "../settings/utils.js";
import type { StashValueWidget } from "@/web/overlay/interfaces";
import HotkeysGeneric, { HotkeySchema } from "../settings/HotkeysGeneric.vue";
import { DEFAULT_HISTORY_LIMIT } from "./WidgetStashValue.vue";
import { DEFAULT_SESSION_IDLE_MINUTES } from "./widget-config";
import { STASH_TAB_TYPES } from "@ipc/stash-tab-types";
import { MainProcess } from "@/web/background/IPC";
import { useStashHistory } from "./history";

const props = defineProps(configProp<StashValueWidget>());
const { t } = useI18n();
const {
  league,
  problem,
  saveFailed,
  forget: forgetHistory,
} = useStashHistory();

const hotkeys = computed<HotkeySchema[]>(() => [
  {
    translationKey: "stash_value.read_key",
    config: _configModelValue(props.configWidget, "readKey"),
  },
]);

/** Every tab type the reader supports. */
const tabTypes = STASH_TAB_TYPES;

function setLimit(tab: string, e: Event) {
  const n = Math.round(Number((e.target as HTMLInputElement).value));
  if (!Number.isFinite(n)) return;
  const limit = Math.min(500, Math.max(2, n));
  // older snapshots are trimmed by the widget once the settings are saved
  props.configWidget.historyLimit = {
    ...props.configWidget.historyLimit,
    [tab]: limit,
  };
}

function setSessionIdle(e: Event) {
  const n = Math.round(Number((e.target as HTMLInputElement).value));
  if (!Number.isFinite(n)) return;
  props.configWidget.sessionIdleMinutes = Math.min(240, Math.max(1, n));
}

function openBackups() {
  MainProcess.sendEvent({
    name: "CLIENT->MAIN::user-action",
    payload: { action: "open-stash-backups" },
  });
}

// History lives outside the config, so forgetting acts at once (not on Save): ask twice.
const confirmingForget = shallowRef(false);
function forget() {
  if (!confirmingForget.value) {
    confirmingForget.value = true;
    return;
  }
  confirmingForget.value = false;
  forgetHistory();
}
</script>
