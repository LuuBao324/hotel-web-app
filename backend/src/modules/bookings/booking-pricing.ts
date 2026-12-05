type NightlyRate = {
    pricePerNight: number;
};

export function calculateRoomSubtotal(rates: NightlyRate[]): bigint {
    let subTotal = 0n;
    for (const rate of rates) {
        subTotal += BigInt(rate.pricePerNight);
    }

    return subTotal;
}
