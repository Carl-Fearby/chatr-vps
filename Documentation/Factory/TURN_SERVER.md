# TURN Server on the VPS (Coturn)

Voice calls use WebRTC. Most calls are peer-to-peer; Coturn is only needed as a relay when both participants are behind restrictive NAT or firewalls.

Install Coturn on the VPS, bind it to the public network interface, and use a long random shared secret. Allow the Coturn listener and relay port range in the VPS firewall, then add the resulting `turn:` and `turns:` URLs to the backend environment. Keep TURN credentials out of the repository.

The application itself continues to use HTTPS/WebSockets through Nginx. See [Voice Calls](../Features/VOICE_CALLS.md) for the client and signaling flow.
