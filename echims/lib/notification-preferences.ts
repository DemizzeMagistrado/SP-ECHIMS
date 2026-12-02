// Bell notification sources a user can hide (Settings › Notifications). The values match the
// CHECK on user_notification_preference.muted_modules and the feeds' source_module.
export const NOTIFICATION_SOURCES = [
  { label: 'Missed vaccinations', description: 'Children with a missed or overdue dose', modules: ['VACCINATION'] },
  { label: 'Vaccination records', description: 'Records returned for correction or resubmitted', modules: ['VACCINATION_RECORD'] },
  { label: 'Nutrition', description: 'Malnutrition and nutrition follow-up alerts', modules: ['NUTRITION'] },
  { label: 'Child follow-up', description: 'Children due for a follow-up visit', modules: ['CHILD_FOLLOW_UP'] },
  { label: 'Health activities', description: 'Requests, reviews and schedule changes', modules: ['HEALTH_ACTIVITY'] },
  { label: 'Inventory', description: 'Low stock and batches near expiry', modules: ['INVENTORY'] },
  { label: 'Child transfers and age-outs', description: 'Transfers between barangays or RHUs and children aging out', modules: ['CHILD_TRANSFER', 'CHILD_AGE_ARCHIVE'] },
] as const

export const NOTIFICATION_MODULES: readonly string[] = NOTIFICATION_SOURCES.flatMap((s) => s.modules)
