/* Hide to tray, beside the window buttons (teammates phase 4). It hides the
   window whatever the background setting says, and Conn and its routines
   keep running. A desktop with no tray host (plain GNOME) shows no icon,
   and Electron cannot tell, so the tooltip says how to get back either way. */
export const HIDE_TITLE = 'Hide to tray: Conn keeps running and routines still happen. Bring it back from the tray icon, or open Conn again if your desktop shows no tray.';
