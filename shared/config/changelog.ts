type ChangeKind = 'added' | 'improved' | 'fixed'
export type Release = {
  version: string
  date: string
  status: 'upcoming' | 'released'
  title: string
  announcement?: { enabled: boolean; image: string; highlights: string[] }
  groups: Array<{ kind: ChangeKind; items: string[] }>
}

// Dates identify changelog versions; these are not Git tags.
// Baseline: successful production Deploy job on 2026-10-04, commit 73b4b40.
// https://github.com/LokkiDog/apartapp/actions/runs/37187284603
// The next entry includes 78a6938, 1ea6c72 and the account/notification changes.
// On release, set its status to released and date to the actual release date.
export const changelog: Release[] = [
  {
    version: '2026.12.18', date: '2026-12-18', status: 'upcoming', title: 'taskCostsAndProblems',
    groups: [
      { kind: 'added', items: ['payoutLedger', 'taskExpenses', 'expenseCategories', 'taskCosts', 'problemCash'] },
      { kind: 'improved', items: ['bookingCleaningForm', 'linkedTaskActions', 'taskRowFeedback'] },
      { kind: 'fixed', items: ['cleanerVisibility'] }
    ]
  },
  {
    version: '2026.12.16', date: '2026-12-16', status: 'upcoming', title: 'bookingAvailability',
    groups: [
      { kind: 'added', items: ['availabilitySearch', 'availabilityOffer', 'bookingDashboard'] }
    ]
  },
  {
    version: '2026.12.15', date: '2026-12-15', status: 'upcoming', title: 'bookingPeriodsAndAppearance',
    groups: [
      { kind: 'added', items: ['bookingPeriodFilter', 'bookingHotelGroups', 'bookingFromApartment', 'personalAppearance'] },
      { kind: 'improved', items: ['calendarStayAppearance', 'bookingListSettings', 'clientModulePanel', 'profileLanguage', 'rowInteractionSpacing'] }
    ]
  },
  {
    version: '2026.12.13', date: '2026-12-13', status: 'upcoming', title: 'checklistsCleaningPhotosAndBookingMoves',
    groups: [
      { kind: 'added', items: ['cleaningApartmentGallery', 'checklistLibrary', 'bookingApartmentMove', 'userRoleEditing', 'bookingOnlyMineFilter'] },
      { kind: 'improved', items: ['groupedChecklists', 'formCloseProtection', 'bookingDestinationAvailability', 'bookingOwnerFilterGroups'] },
      { kind: 'fixed', items: ['staleBookingImportConflicts', 'uniqueStayCleaning', 'lastAdministratorProtection'] }
    ]
  },
  {
    version: '2026.12.09', date: '2026-12-09', status: 'released', title: 'bookingGuestsAndApartmentSettings',
    groups: [
      { kind: 'added', items: ['bookingGuestSelection', 'clientLinenControl'] },
      { kind: 'improved', items: ['bookingFiltersAndToolbar', 'bookingImportEdits', 'bookingImportDisconnect', 'apartmentPublicationSection', 'compactUserSettings', 'bookingRowSpacing'] },
      { kind: 'fixed', items: ['vikaBookingDates', 'apartmentLinenSetting'] }
    ]
  },
  {
    version: '2026.12.06', date: '2026-12-06', status: 'upcoming', title: 'dialogsPhotosAndPasswordReset',
    groups: [
      { kind: 'added', items: ['adminPasswordReset'] },
      { kind: 'improved', items: ['centeredWorkDialogs', 'attachmentPhotoViewer'] }
    ]
  },
  {
    version: '2026.11.03', date: '2026-11-03', status: 'upcoming', title: 'guestAndApartments',
    groups: [
      { kind: 'added', items: ['guestCatalogue', 'publicSiteSettings', 'publicationSettings', 'bookingIntegration', 'operationsDashboard'] },
      { kind: 'improved', items: ['publicationLanguages', 'apartmentPhotos', 'savedApartmentFilters', 'compactNavigation', 'dashboardPlanning', 'catalogueSearch'] },
      { kind: 'fixed', items: ['publicationValidation', 'publicationPrivacy'] }
    ]
  },
  {
    version: '2026.10.26', date: '2026-10-26', status: 'upcoming', title: 'accountAndWork',
    announcement: { enabled: true, image: '/images/releases/2026-10-26-features.webp', highlights: ['profile', 'security', 'notifications'] },
    groups: [
      { kind: 'added', items: ['profile', 'security', 'notifications'] },
      { kind: 'improved', items: ['calendar', 'expenseReports', 'serviceTranslations', 'navigation'] },
      { kind: 'fixed', items: ['reload'] }
    ]
  },
  {
    version: '2026.10.04', date: '2026-10-04', status: 'released', title: 'unifiedInterface',
    groups: [{ kind: 'improved', items: ['consistentDesign', 'languages', 'liveUpdates'] }]
  }
]

export function latestReleaseAnnouncement(releases: readonly Release[] = changelog) {
  return [...releases].filter(release => release.status === 'released' && release.announcement?.enabled)
    .sort((left, right) => right.version.localeCompare(left.version))[0] ?? null
}
export function releaseAnchor(version: string) { return `release-${version.replaceAll('.', '-')}` }
export function hasSeenRelease(lastSeen: string | null, version: string) { return lastSeen !== null && lastSeen >= version }
