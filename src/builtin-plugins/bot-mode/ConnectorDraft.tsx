import { createContext, useContext, useState, type ReactNode } from "react";
import { Dialog } from "@qianji/client-primitives";
import { closeBotConnectorDrilldown } from "./botUiActions";
import { useBotUiState } from "./botUiAtoms";
import { botSettingsPageId, getBotSettingsNavigator } from "./botSettingsNavigator";

const BackContext = createContext<(() => void) | null>(null);

/** Use on navigation only. Successful saves can leave without discarding a draft. */
export function useConnectorBack() {
  const { connectorOriginTab } = useBotUiState();
  return useContext(BackContext) ?? (() => closeBotConnectorDrilldown(connectorOriginTab));
}

export function ConnectorDraftGuard({ children, isDirty }: { children: ReactNode; isDirty: () => boolean }) {
  const { connectorOriginTab } = useBotUiState();
  const [confirm, setConfirm] = useState(false);
  const close = () => closeBotConnectorDrilldown(connectorOriginTab);
  const back = () => {
    // Moving to another tab already runs the shell's draft guard. Do not change the
    // connector selection until the shell actually commits the navigation.
    const navigation = getBotSettingsNavigator();
    if (connectorOriginTab && connectorOriginTab !== "connectors" && navigation) {
      navigation.open(botSettingsPageId(connectorOriginTab));
    } else if (isDirty()) setConfirm(true);
    else close();
  };
  return (
    <BackContext.Provider value={back}>
      {children}
      {confirm && <Dialog open containFocus title="放弃未保存的设置？" onOpenChange={() => setConfirm(false)}
        footer={<>
          <button type="button" className="qj-bset-btn soft" onClick={() => setConfirm(false)}>继续编辑</button>
          <button type="button" className="qj-bset-btn danger" onClick={() => { setConfirm(false); close(); }}>放弃更改</button>
        </>}>
        返回后，刚才填写的内容会丢失。
      </Dialog>}
    </BackContext.Provider>
  );
}

export function ConnectorBackButton({ children }: { children: ReactNode }) {
  const onBack = useConnectorBack();
  return <button type="button" className="qj-bset-crumb-back" onClick={onBack}>{children}</button>;
}
