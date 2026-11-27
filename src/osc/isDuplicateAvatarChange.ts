export function isDuplicateAvatarChange(
  avatarId: string,
  receivedAt: number,
  previousId: string | null,
  previousTime: number
): boolean {
  const elapsed = receivedAt - previousTime
  return avatarId === previousId && elapsed >= 0 && elapsed < 2000
}
