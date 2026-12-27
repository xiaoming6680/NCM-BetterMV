/** Height of one fully extended cinema bar, as a fraction of the frame height. */
export const BAR_HEIGHT = 0.128;

/** Vertical space left above and below centre, in normalised device coordinates. */
export const clearHeight = (amount: number) => 1 - 2 * BAR_HEIGHT * amount;
