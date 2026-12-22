import { useUserActions } from "../../context/UserActionsProvider";
import {ComboboxProps} from "@mantine/core";
import ActionSelect from "./ActionSelect";
import useAccessControl from "../../hooks/useAccessControl";

const ActionSelector = ({comboboxProps}: {comboboxProps?: ComboboxProps}) => {

    //Use the user action context to get the user actions
    const userActions = useUserActions();
    const {isAuthorized} = useAccessControl();

    if (!userActions?.actions || userActions.actions.length<2) { // if the user have access to less than 2 actions, don't show the selector
        return (<></>);
    }

    // Story 5.3 : qui voit déjà toutes ses Actions sans voir les contrats (garagiste) n'a rien à changer d'Action
    if (isAuthorized('garage.view_all_actions') && !isAuthorized('api.view_contract')) {
        return (<></>);
    }

    return (
        <ActionSelect
            onChange={(value) => {
                if(!value) return;
                userActions.changeCurrentAction(value?.id);}
            }
            value={userActions.current_action}
            comboboxProps={comboboxProps}
        />

    );
}

export default ActionSelector;