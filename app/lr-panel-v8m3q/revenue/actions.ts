"use server";

import { saveFinanceSettings as _saveSettings, type FinanceSettings } from "@/lib/finance";

export async function saveFinanceSettingsAction(
  input: Partial<FinanceSettings>
): Promise<{ ok: boolean; error?: string }> {
  return _saveSettings(input);
}
