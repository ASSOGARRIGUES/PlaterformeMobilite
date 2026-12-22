import {renderToStaticMarkup} from "react-dom/server";
import {MantineProvider} from "@mantine/core";
import {beforeEach, describe, expect, it, vi} from "vitest";
import {useGetIdentity} from "@refinedev/core";
import Dashboard from "../pages/dashboard/Dashboard";

const {table} = vi.hoisted(() => ({table: vi.fn((_props: any) => null)}));

vi.mock("@refinedev/core", () => ({useGetIdentity: vi.fn()}));
vi.mock("../hooks/useAccessControl", () => ({default: () => ({isAuthorized: () => true})}));
vi.mock("../components/layout/PageBar", () => ({PageBar: () => null}));
vi.mock("../components/dashboard/BackTodayTable", () => ({default: table}));
vi.mock("../components/dashboard/LateReturnTable", () => ({default: table}));
vi.mock("../components/dashboard/OnGoingContractTable", () => ({default: table}));
vi.mock("../components/dashboard/WaitingForPaymentTable", () => ({default: table}));

const render = (identity: any) => {
    vi.mocked(useGetIdentity).mockReturnValue(identity);
    return renderToStaticMarkup(<MantineProvider><Dashboard/></MantineProvider>);
};

describe("Dashboard", () => {
    beforeEach(() => {
        table.mockClear();
    });

    it("ne charge aucune liste tant que l'utilisateur est inconnu", () => {
        render({data: undefined, isLoading: true});
        expect(table).not.toHaveBeenCalled();
    });

    it("charge les quatre listes avec l'utilisateur", () => {
        const me = {id: 7};
        render({data: me, isLoading: false});
        expect(table).toHaveBeenCalledTimes(4);
        table.mock.calls.forEach(([props]) => expect(props.onlyForUser).toBe(me));
    });

    it("affiche un message si l'utilisateur ne peut pas être chargé", () => {
        expect(render({data: undefined, isLoading: false})).toContain("Impossible de charger vos contrats");
        expect(table).not.toHaveBeenCalled();
    });
});
