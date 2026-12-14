import {Button} from "@mantine/core";
import {IconBug} from "@tabler/icons-react";
import React from "react";
import {useBugReporter} from "../../context/BugReporterProvider";
import CanAccess from "../CanAccess";

const OpenBugReportButton = () => {

    const {openBugModal} = useBugReporter();

    return (
        <CanAccess permKey={"bugtracker.add_bug"}>
            <Button onClick={openBugModal} size="xs" mih={{base: 48, sm: 30}} leftSection={<IconBug size={20}/>}>
                Signaler un bug
            </Button>
        </CanAccess>
    )

}

export default OpenBugReportButton;
