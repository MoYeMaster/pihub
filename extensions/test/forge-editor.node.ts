// The editor component tests use a local client, not SSH or remote files.

export function server() {
	return { options: { leaveOut: ["ssh"] }, reset: () => {} };
}
