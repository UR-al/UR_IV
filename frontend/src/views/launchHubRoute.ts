/** The hub is a pinned navigation destination, outside the user's sortable tab list. */
export const launchHubRoute = {
  path: '/hub', name: 'hub', meta: { title: '모델 허브' },
  component: () => import('./LaunchHubView.vue'),
}
