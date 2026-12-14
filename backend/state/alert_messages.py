"""Every alert title and message, in ONE place.

The wording below is PLACEHOLDER text: the terminal validator has not approved it
yet. To change what the dashboard and the Violation Logs page show, edit only the
strings in MESSAGES. Available placeholders:

    {bay}            bay number, e.g. 3
    {vehicle_type}   detected vehicle type: Bus or UV Express
    {allowed_type}   vehicle type the bay is meant for
    {limit_minutes}  maximum stay in minutes, e.g. 15

Text is built when it is read, so a change here also applies to older records.
Spoken announcements are a later task; the existing browser speech in
src/App.tsx is not driven by this file yet.
"""

MESSAGES = {
    'overstay': {
        'title': '[DRAFT] Overstay Violation',
        'message': '[DRAFT] Bay {bay}: {vehicle_type} has stayed longer than the {limit_minutes}-minute limit.',
    },
    'wrong_vehicle_type': {
        'title': '[DRAFT] Wrong Vehicle Type',
        'message': '[DRAFT] Bay {bay} is for {allowed_type} only, but a {vehicle_type} is parked there.',
    },
}


class _Missing(dict):
    def __missing__(self, key):
        return '?'


def _minutes(value):
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def render(violation_type, **values):
    """Return {'title', 'message'} for one alert; unknown placeholders show '?'."""
    template = MESSAGES[violation_type]
    if 'limit_minutes' in values:
        values['limit_minutes'] = _minutes(values['limit_minutes'])
    fields = _Missing({key: value for key, value in values.items() if value is not None})
    return {'title': template['title'].format_map(fields), 'message': template['message'].format_map(fields)}
