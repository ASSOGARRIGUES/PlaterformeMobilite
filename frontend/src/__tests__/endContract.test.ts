import {beforeEach, describe, expect, it, vi} from "vitest";
import * as Sentry from "@sentry/react";
import {cancelEndMinutesLeft, getDaysLate, getTrip, isRecentContract} from "../utils/endContract";
import {reportEndWarning} from "../utils/reportEndWarning";

vi.mock("@sentry/react", () => ({captureMessage: vi.fn()}));

const now = new Date(2026, 11, 14, 15, 0);
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60000).toISOString();

describe("getTrip", () => {
    it("computes the distance and the daily average since the start date", () => {
        expect(getTrip("2026-11-16", 139000, 139880, now)).toEqual({distance: 880, days: 28, kmPerDay: 31, isUnusual: false});
    });

    it("warns above 250 km per day, not at 250", () => {
        expect(getTrip("2026-12-04", 0, 2500, now)).toMatchObject({days: 10, kmPerDay: 250, isUnusual: false});
        expect(getTrip("2026-12-04", 0, 2510, now)).toMatchObject({kmPerDay: 251, isUnusual: true});
    });

    it("counts at least one day, even for a contract that has not started", () => {
        expect(getTrip("2026-12-14", 0, 100, now).days).toBe(1);
        expect(getTrip("2026-12-20", 0, 100, now).days).toBe(1);
    });

    it("is not shifted by daylight saving time or by the hour of the day", () => {
        expect(getTrip("2026-10-24", 0, 0, new Date(2026, 9, 26, 0, 5)).days).toBe(2);
        expect(getTrip("2026-10-24", 0, 0, new Date(2026, 9, 26, 23, 55)).days).toBe(2);
    });
});

describe("getDaysLate", () => {
    it("counts the days after the planned end, never below zero", () => {
        expect(getDaysLate("2026-12-10", now)).toBe(4);
        expect(getDaysLate("2026-12-14", now)).toBe(0);
        expect(getDaysLate("2026-12-20", now)).toBe(0);
    });
});

describe("15 minutes delay", () => {
    it("flags a contract created less than 15 minutes ago", () => {
        expect(isRecentContract(minutesAgo(14.7), now)).toBe(true);
        expect(isRecentContract(minutesAgo(15), now)).toBe(false);
    });

    it("gives the minutes left to cancel a closing", () => {
        expect(cancelEndMinutesLeft(minutesAgo(3), now)).toBe(12);
        expect(cancelEndMinutesLeft(minutesAgo(14.5), now)).toBe(1);
        expect(cancelEndMinutesLeft(minutesAgo(15), now)).toBe(0);
        expect(cancelEndMinutesLeft(null, now)).toBe(0);
    });
});

describe("reportEndWarning", () => {
    beforeEach(() => {
        vi.mocked(Sentry.captureMessage).mockClear();
    });

    it("sends nothing when no warning was shown", () => {
        reportEndWarning(1, {recent: false}, "confirmed");
        expect(Sentry.captureMessage).not.toHaveBeenCalled();
    });

    it("sends one message with the warnings, the outcome and figures only", () => {
        reportEndWarning(1, {recent: true, unusualTrip: getTrip("2026-12-14", 0, 900, now)}, "abandoned");
        expect(Sentry.captureMessage).toHaveBeenCalledTimes(1);
        expect(Sentry.captureMessage).toHaveBeenCalledWith(expect.any(String), {
            level: "info",
            fingerprint: ["contract-end-warning"],
            tags: {end_warning: "recent+km", end_warning_outcome: "abandoned"},
            extra: {contract_id: 1, km_per_day: 900, distance: 900, days: 1},
        });
    });
});
