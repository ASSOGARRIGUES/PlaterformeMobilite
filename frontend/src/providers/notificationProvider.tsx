import {NotificationProvider} from "@refinedev/core";
import {hideNotification, showNotification, updateNotification} from "@mantine/notifications";
import {ActionIcon, Box, Group, Text, useMantineTheme} from "@mantine/core";
import React from "react";
import {RingCountdown} from "../components/forkedFromRefine/RingCountdown";
import {IconCheck, IconRotate2, IconWifiOff, IconX} from "@tabler/icons-react";
import {networkNotification, READ_FAILED_MESSAGE} from "../utils/networkError";


export const useNotificationProvider = (): NotificationProvider => {
  const activeNotifications: string[] = [];

  const theme = useMantineTheme();

  const isNotificationActive = (key?: string) => {
    return activeNotifications.includes(key as string);
  };

  const addNotification = (key?: string) => {
    if (key) {
      const index = activeNotifications.indexOf(key);
      if (index === -1) {
        activeNotifications.push(key);
      }
    }
  };

  const removeNotification = (key?: string) => {
    if (key) {
      const index = activeNotifications.indexOf(key);
      if (index > -1) {
        activeNotifications.splice(index, 1);
      }
    }
  };

  const notificationProvider: NotificationProvider = {
    open: ({
      message,
      description,
      type,
      undoableTimeout,
      key,
      cancelMutation,
    }) => {
      if (type === "progress") {
        if (isNotificationActive(key)) {
          updateNotification({
            id: key!,
            message: (
              <Group justify="apart" >
                <Group gap="xs" justify="center">
                  <RingCountdown undoableTimeout={undoableTimeout ?? 0} />
                  <Box>
                    <Text>{message}</Text>
                    {description && <Text>{description}</Text>}
                  </Box>
                </Group>
                <ActionIcon
                  variant="default"
                  onClick={() => {
                    cancelMutation?.();
                    if (key) {
                      removeNotification(key);
                      hideNotification(key);
                    }
                  }}
                >
                  <IconRotate2 size={18} />
                </ActionIcon>
              </Group>
            ),
            styles: {
              root: {
                paddingLeft: "8px",
                paddingTop: "0px",
                paddingBottom: "0px",
                "&::before": { display: "none" },
              },
            },
            disallowClose: true,
            autoClose: false,
            withBorder: true,
          });
        } else {
          addNotification(key);
          showNotification({
            id: key,
            message: (
              <Group justify="apart" >
                <Group gap="xs" justify="center">
                  <RingCountdown undoableTimeout={undoableTimeout ?? 0} />
                  <Box>
                    <Text>{message}</Text>
                    {description && <Text>{description}</Text>}
                  </Box>
                </Group>
                <ActionIcon
                  variant="default"
                  onClick={() => {
                    cancelMutation?.();
                    if (key) {
                      removeNotification(key);
                      hideNotification(key);
                    }
                  }}
                >
                  <IconRotate2 size={18} />
                </ActionIcon>
              </Group>
            ),

            styles: {
              root: {
                paddingLeft: "8px",
                paddingTop: "0px",
                paddingBottom: "0px",
                "&::before": { display: "none" },
              },
            },
            disallowClose: true,
            autoClose: false,
            withBorder: true,
          });
        }
      } else {
        // Erreur réseau (story 6.2) : « Pas de réseau » ou « Réponse non reçue », sans code technique
        const network = type === "error" ? networkNotification(description) : undefined;
        if (network) {
          // Lecture sans réponse : une seule notification pour toutes les requêtes de la page, sinon elles s'empilent
          // et cachent « Réessayer » de l'écran « Le chargement est long »
          if (description === READ_FAILED_MESSAGE) key = "network-read";
          message = network.message;
          description = network.title;
        }
        const icon = type === "success" ? <IconCheck size={18} /> : network ? <IconWifiOff size={18} /> : <IconX size={18} />;
        if (isNotificationActive(key)) {
          updateNotification({
            id: key!,
            color: type === "success" ? theme.primaryColor : "red",
            icon,
            message,
            title: description,
            autoClose: 5000,
            withBorder: true,
          });
        } else {
          addNotification(key);
          showNotification({
            id: key!,
            color: type === "success" ? theme.primaryColor : "red",
            icon,
            message,
            title: description,
            onClose: () => {
              removeNotification(key);
            },
            autoClose: 5000,
            withBorder: true,
          });
        }
      }
    },
    close: (key) => {
      removeNotification(key);
      hideNotification(key);
    },
  };

  return notificationProvider;
};
